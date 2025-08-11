#!/usr/bin/env node
/**
 * VLM CLI - Vision Language Model command-line interface
 * 
 * A standalone CLI tool for vision analysis via Ollama
 * Can be called from any MCP server or shell script
 * 
 * Usage:
 *   ./vlm.mjs describe --image screen.png --prompt "What's wrong?"
 *   ./vlm.mjs ocr --image document.png --engine tesseract
 *   ./vlm.mjs find --image app.png --query "Submit button"
 *   ./vlm.mjs health
 */

import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Parse command line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const result = {
    command: args[0] || "help",
    options: {}
  };
  
  for (let i = 1; i < args.length; i++) {
    if (args[i].startsWith("--")) {
      const key = args[i].slice(2);
      const value = args[i + 1] && !args[i + 1].startsWith("--") ? args[++i] : true;
      result.options[key] = value;
    }
  }
  
  return result;
}

// Get option with fallback
function getOption(options, name, fallback = null) {
  return options[name] !== undefined ? options[name] : fallback;
}

// Configuration from environment
const OLLAMA_HOST = process.env.OLLAMA_HOST || "127.0.0.1";
const OLLAMA_PORT = parseInt(process.env.OLLAMA_PORT || "11434");
const DEFAULT_MODEL = process.env.VISION_MODEL || "llava:7b";
const DEFAULT_OCR_MODEL = process.env.OCR_MODEL || "llava:7b";

// Helper: HTTP POST to Ollama
function postJSON(path, body) {
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: OLLAMA_HOST,
        port: OLLAMA_PORT,
        path,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(data)
        }
      },
      res => {
        let buf = "";
        res.on("data", chunk => buf += chunk);
        res.on("end", () => resolve({ status: res.statusCode, body: buf }));
      }
    );
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

// Helper: Call Ollama
async function ollamaGenerate({ model, prompt, imagesB64, num_predict = 1024 }) {
  const { status, body } = await postJSON("/api/generate", {
    model,
    prompt,
    images: imagesB64,
    stream: false,
    options: { 
      num_predict,
      temperature: 0.1 
    }
  });
  
  if (status !== 200) {
    throw new Error(`Ollama error ${status}: ${body}`);
  }
  
  const parsed = JSON.parse(body);
  return parsed.response || "";
}

// Convert file to base64
async function fileToBase64(filePath) {
  const buffer = await readFile(filePath);
  return buffer.toString("base64");
}

// Run Tesseract OCR
async function runTesseract(imagePath) {
  return new Promise((resolve, reject) => {
    const tesseract = spawn("tesseract", [imagePath, "stdout"], {
      stdio: ["ignore", "pipe", "pipe"]
    });
    
    let output = "";
    let error = "";
    
    tesseract.stdout.on("data", data => output += data.toString("utf8"));
    tesseract.stderr.on("data", data => error += data.toString("utf8"));
    
    tesseract.on("close", code => {
      if (code === 0) {
        resolve(output.trim());
      } else {
        reject(new Error(`Tesseract failed: ${error || `exit code ${code}`}`));
      }
    });
  });
}

// Command: describe
async function cmdDescribe(options) {
  const imagePath = getOption(options, "image");
  if (!imagePath) {
    throw new Error("--image path required");
  }
  
  const prompt = getOption(options, "prompt", "Describe the UI and any visible errors or issues.");
  const model = getOption(options, "model", DEFAULT_MODEL);
  const maxTokens = parseInt(getOption(options, "max-tokens", "1024"));
  
  const imageB64 = await fileToBase64(imagePath);
  
  const systemPrompt = [
    "You are a UI/UX QA assistant.",
    "Be concise and specific.",
    "Identify visible errors, alerts, toasts, stack traces, or broken layouts.",
    "If the UI appears normal, briefly describe what you see."
  ].join("\n");
  
  const fullPrompt = `${systemPrompt}\n\nUSER:\n${prompt}`;
  
  const response = await ollamaGenerate({
    model,
    prompt: fullPrompt,
    imagesB64: [imageB64],
    num_predict: maxTokens
  });
  
  return { text: response };
}

// Command: OCR
async function cmdOCR(options) {
  const imagePath = getOption(options, "image");
  if (!imagePath) {
    throw new Error("--image path required");
  }
  
  const engine = getOption(options, "engine", "vlm");
  const model = getOption(options, "model", DEFAULT_OCR_MODEL);
  
  if (engine === "tesseract") {
    try {
      const text = await runTesseract(imagePath);
      return { text, engine: "tesseract" };
    } catch (error) {
      console.error("Tesseract failed, falling back to VLM:", error.message);
    }
  }
  
  // VLM OCR
  const imageB64 = await fileToBase64(imagePath);
  
  const prompt = [
    "Extract ALL visible text from this image.",
    "Return text exactly as shown, preserving line breaks.",
    "Return ONLY the extracted text, no commentary."
  ].join("\n");
  
  const response = await ollamaGenerate({
    model,
    prompt,
    imagesB64: [imageB64],
    num_predict: 2048
  });
  
  return { text: response, engine: "vlm" };
}

// Command: find text
async function cmdFind(options) {
  const imagePath = getOption(options, "image");
  const query = getOption(options, "query");
  
  if (!imagePath || !query) {
    throw new Error("--image and --query required");
  }
  
  const model = getOption(options, "model", DEFAULT_MODEL);
  const fuzzy = getOption(options, "fuzzy", "true") === "true";
  
  const imageB64 = await fileToBase64(imagePath);
  
  const prompt = [
    'Find text on screen. Return ONLY valid JSON:',
    '{"matches": [{"text": "...", "confidence": 0-1, "bbox": {"x": 0, "y": 0, "width": 0, "height": 0}}]}',
    'Coordinates are CSS pixels from top-left.',
    fuzzy ? 'Include partial matches with lower confidence.' : 'Only exact matches.',
    `Find: "${query}"`
  ].join("\n");
  
  const response = await ollamaGenerate({
    model,
    prompt,
    imagesB64: [imageB64],
    num_predict: 1024
  });
  
  // Try to parse JSON
  try {
    const trimmed = response.trim();
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const json = JSON.parse(trimmed.slice(start, end + 1));
      return json;
    }
  } catch {}
  
  return { matches: [], note: "Failed to parse", raw: response.substring(0, 200) };
}

// Command: health check
async function cmdHealth() {
  try {
    // Use GET request for /api/tags
    const response = await fetch(`http://${OLLAMA_HOST}:${OLLAMA_PORT}/api/tags`);
    
    if (!response.ok) {
      throw new Error(`Ollama not responding (status ${response.status})`);
    }
    
    const body = await response.text();
    
    const data = JSON.parse(body);
    const models = data.models || [];
    
    // Check for vision models
    const visionModels = models.filter(m => 
      m.name.includes("vision") || 
      m.name.includes("qwen") || 
      m.name.includes("llava") || 
      m.name.includes("minicpm")
    );
    
    // Check Tesseract
    let tesseractAvailable = false;
    try {
      await new Promise((resolve, reject) => {
        const proc = spawn("tesseract", ["--version"], { stdio: "ignore" });
        proc.on("close", code => code === 0 ? resolve(true) : reject());
        proc.on("error", reject);
      });
      tesseractAvailable = true;
    } catch {
      // Tesseract not available - that's okay
    }
    
    return {
      status: "healthy",
      ollama: {
        host: `${OLLAMA_HOST}:${OLLAMA_PORT}`,
        connected: true,
        vision_models: visionModels.map(m => m.name),
        total_models: models.length
      },
      tesseract: tesseractAvailable,
      defaults: {
        vision_model: DEFAULT_MODEL,
        ocr_model: DEFAULT_OCR_MODEL
      }
    };
  } catch (error) {
    return {
      status: "error",
      error: error.message,
      ollama: {
        host: `${OLLAMA_HOST}:${OLLAMA_PORT}`,
        connected: false
      }
    };
  }
}

// Show help
function showHelp() {
  console.log(`
VLM CLI - Vision Language Model Interface

Commands:
  describe    Analyze and describe an image
  ocr         Extract text from an image
  find        Find specific text in an image
  health      Check Ollama connection and models
  help        Show this help message

Usage:
  vlm describe --image <path> [--prompt <text>] [--model <name>]
  vlm ocr --image <path> [--engine vlm|tesseract] [--model <name>]
  vlm find --image <path> --query <text> [--fuzzy true|false] [--model <name>]
  vlm health

Options:
  --image <path>      Path to image file
  --prompt <text>     Custom prompt for describe command
  --query <text>      Text to search for in find command
  --model <name>      Ollama model to use (default: ${DEFAULT_MODEL})
  --engine <type>     OCR engine: vlm or tesseract (default: vlm)
  --fuzzy <bool>      Allow fuzzy matching in find (default: true)
  --max-tokens <n>    Maximum tokens for response (default: 1024)

Environment Variables:
  OLLAMA_HOST         Ollama server host (default: 127.0.0.1)
  OLLAMA_PORT         Ollama server port (default: 11434)
  VISION_MODEL        Default vision model (default: qwen2.5-vision:7b)
  OCR_MODEL           Default OCR model (default: minicpm-v:8b-2.6)

Examples:
  vlm describe --image screenshot.png
  vlm describe --image error.png --prompt "What error is shown?"
  vlm ocr --image document.pdf --engine tesseract
  vlm find --image app.png --query "Submit" --fuzzy false
`);
}

// Main
async function main() {
  const { command, options } = parseArgs();
  
  try {
    let result;
    
    switch (command) {
      case "describe":
        result = await cmdDescribe(options);
        break;
      case "ocr":
        result = await cmdOCR(options);
        break;
      case "find":
        result = await cmdFind(options);
        break;
      case "health":
        result = await cmdHealth();
        break;
      case "help":
      case "--help":
      case "-h":
        showHelp();
        process.exit(0);
      default:
        console.error(`Unknown command: ${command}`);
        showHelp();
        process.exit(1);
    }
    
    // Output as JSON
    console.log(JSON.stringify(result, null, 2));
    
  } catch (error) {
    console.error(JSON.stringify({
      error: error.message,
      command
    }, null, 2));
    process.exit(1);
  }
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}