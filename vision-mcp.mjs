#!/usr/bin/env node
/**
 * Vision MCP Server
 * Provides vision analysis capabilities via local Ollama models
 * 
 * Available tools:
 * - vision.describe: Analyze screenshots and describe UI/errors
 * - vision.ocr: Extract text from images (VLM or Tesseract)
 * - vision.find_text: Find specific text with bounding boxes
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import http from "node:http";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";

const server = new McpServer({ 
  name: "vision-mcp", 
  version: "1.0.0" 
});

const transport = new StdioServerTransport();

// Configuration
const OLLAMA_HOST = process.env.OLLAMA_HOST || "127.0.0.1";
const OLLAMA_PORT = parseInt(process.env.OLLAMA_PORT || "11434");
const DEFAULT_MODEL = process.env.VISION_MODEL || "llava:7b";
const DEFAULT_OCR_MODEL = process.env.OCR_MODEL || "llava:7b";
const MAX_TOKENS = parseInt(process.env.MAX_TOKENS || "1024");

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

// Helper: Call Ollama generate endpoint
async function ollamaGenerate({ model, prompt, imagesB64, num_predict = MAX_TOKENS, temperature = 0.1 }) {
  try {
    const { status, body } = await postJSON("/api/generate", {
      model,
      prompt,
      images: imagesB64, // Ollama expects array of base64 strings (no data: prefix)
      stream: false,
      options: { 
        num_predict,
        temperature // Lower temperature for more deterministic outputs
      }
    });
    
    if (status !== 200) {
      console.error(`Ollama error ${status}: ${body}`);
      throw new Error(`Ollama API error: ${status}`);
    }
    
    const parsed = JSON.parse(body);
    return parsed.response || "";
  } catch (error) {
    console.error("Ollama generate error:", error);
    throw error;
  }
}

// Helper: Clean base64 string (remove data URL prefix if present)
function cleanBase64(b64) {
  if (b64.startsWith("data:")) {
    return b64.replace(/^data:image\/\w+;base64,/, "");
  }
  return b64;
}

// Helper: Run Tesseract OCR
async function runTesseractOCR(imageB64) {
  return new Promise((resolve, reject) => {
    // Convert base64 to stdin for tesseract
    const imageBuffer = Buffer.from(imageB64, "base64");
    const tesseract = spawn("tesseract", ["stdin", "stdout"], {
      stdio: ["pipe", "pipe", "pipe"]
    });
    
    let output = "";
    let error = "";
    
    tesseract.stdout.on("data", data => output += data.toString("utf8"));
    tesseract.stderr.on("data", data => error += data.toString("utf8"));
    
    tesseract.on("close", code => {
      if (code === 0) {
        resolve({ text: output.trim(), engine: "tesseract" });
      } else {
        reject(new Error(`Tesseract failed: ${error || `exit code ${code}`}`));
      }
    });
    
    tesseract.stdin.write(imageBuffer);
    tesseract.stdin.end();
  });
}

// Tool: vision.describe
server.registerTool(
  "vision.describe",
  {
    title: "Describe an image/screenshot",
    description: "Send a screenshot to a local VLM and get analysis of UI state, errors, or issues",
    inputSchema: z.object({
      image_b64: z.string().describe("Base64-encoded image (PNG/JPEG), with or without data: prefix"),
      prompt: z.string().default("Describe the UI and any visible errors, warnings, or issues."),
      model: z.string().default(DEFAULT_MODEL).describe("Ollama model to use"),
      max_tokens: z.number().int().min(64).max(4096).default(MAX_TOKENS)
    })
  },
  async ({ image_b64, prompt, model, max_tokens }) => {
    try {
      const cleanedB64 = cleanBase64(image_b64);
      
      const systemPrompt = [
        "You are a UI/UX QA assistant analyzing screenshots.",
        "Be concise but specific about what you observe.",
        "Focus on:",
        "- Visible errors, warnings, or alert messages",
        "- Toast notifications or popups",
        "- Stack traces or error details",
        "- Form validation errors",
        "- Broken layouts or missing elements",
        "- Loading states or progress indicators",
        "If the UI appears normal, briefly describe the main elements visible.",
        "Format your response as plain text, use bullet points for multiple issues."
      ].join("\n");
      
      const fullPrompt = `${systemPrompt}\n\nUSER REQUEST:\n${prompt}`;
      
      const response = await ollamaGenerate({
        model,
        prompt: fullPrompt,
        imagesB64: [cleanedB64],
        num_predict: max_tokens
      });
      
      return {
        content: [
          {
            type: "text",
            text: response
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error analyzing image: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: vision.ocr
server.registerTool(
  "vision.ocr",
  {
    title: "Extract text from image",
    description: "Extract all visible text from an image using VLM or Tesseract OCR",
    inputSchema: z.object({
      image_b64: z.string().describe("Base64-encoded image"),
      engine: z.enum(["vlm", "tesseract"]).default("vlm").describe("OCR engine to use"),
      model: z.string().default(DEFAULT_OCR_MODEL).describe("Model for VLM OCR"),
      structured: z.boolean().default(false).describe("Return structured JSON with text blocks")
    })
  },
  async ({ image_b64, engine, model, structured }) => {
    try {
      const cleanedB64 = cleanBase64(image_b64);
      
      if (engine === "tesseract") {
        // Use Tesseract for deterministic OCR
        try {
          const result = await runTesseractOCR(cleanedB64);
          return {
            content: [
              {
                type: "text",
                text: structured 
                  ? JSON.stringify({ text: result.text, engine: "tesseract", blocks: [] }, null, 2)
                  : result.text
              }
            ]
          };
        } catch (tesseractError) {
          // Fallback to VLM if Tesseract fails
          console.error("Tesseract failed, falling back to VLM:", tesseractError);
          engine = "vlm";
        }
      }
      
      // VLM-based OCR
      const prompt = structured
        ? [
            'Extract all visible text and return as JSON:',
            '{"blocks": [{"text": "...", "type": "heading|paragraph|button|label|code|other"}]}',
            'Include ALL text, preserve line breaks, maintain reading order.',
            'Return valid JSON only, no other text.'
          ].join("\n")
        : [
            "Extract ALL visible text from this image.",
            "Return the text exactly as shown, preserving:",
            "- Line breaks and formatting",
            "- Reading order (top to bottom, left to right)",
            "- All text including headers, labels, buttons, errors",
            "Return ONLY the extracted text, no commentary."
          ].join("\n");
      
      const response = await ollamaGenerate({
        model,
        prompt,
        imagesB64: [cleanedB64],
        num_predict: structured ? 2048 : 1536,
        temperature: 0.1 // Low temperature for accuracy
      });
      
      if (structured) {
        // Try to parse as JSON
        try {
          const parsed = JSON.parse(response);
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(parsed, null, 2)
              }
            ]
          };
        } catch {
          // If parsing fails, return the raw response wrapped in a structure
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({ 
                  text: response, 
                  engine: "vlm",
                  note: "Failed to parse structured output" 
                }, null, 2)
              }
            ]
          };
        }
      }
      
      return {
        content: [
          {
            type: "text",
            text: response
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `OCR error: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: vision.find_text
server.registerTool(
  "vision.find_text",
  {
    title: "Find text on screen",
    description: "Locate specific text in an image and return approximate bounding boxes",
    inputSchema: z.object({
      image_b64: z.string().describe("Base64-encoded image"),
      query: z.string().describe("Text to search for"),
      model: z.string().default(DEFAULT_MODEL).describe("Ollama model to use"),
      fuzzy: z.boolean().default(true).describe("Allow fuzzy/partial matches")
    })
  },
  async ({ image_b64, query, model, fuzzy }) => {
    try {
      const cleanedB64 = cleanBase64(image_b64);
      
      const prompt = [
        'You are a UI element locator. Find text on the screen.',
        'Return ONLY valid JSON in this exact format:',
        '{"matches": [{"text": "exact text found", "confidence": 0.0-1.0, "bbox": {"x": 0, "y": 0, "width": 0, "height": 0}}]}',
        '',
        'Rules:',
        '- Coordinates are CSS pixels from top-left (0,0)',
        '- Include ALL occurrences of the target text',
        fuzzy 
          ? '- Include partial/similar matches with lower confidence'
          : '- Only exact matches (case-insensitive)',
        '- If no matches found, return: {"matches": []}',
        '- Return ONLY the JSON, no other text',
        '',
        `Find all occurrences of: "${query}"`
      ].join("\n");
      
      const response = await ollamaGenerate({
        model,
        prompt,
        imagesB64: [cleanedB64],
        num_predict: 1024,
        temperature: 0.1
      });
      
      // Parse the response
      let result;
      try {
        // Try to extract JSON from the response
        const trimmed = response.trim();
        const jsonStart = trimmed.indexOf("{");
        const jsonEnd = trimmed.lastIndexOf("}");
        
        if (jsonStart >= 0 && jsonEnd > jsonStart) {
          const jsonStr = trimmed.slice(jsonStart, jsonEnd + 1);
          result = JSON.parse(jsonStr);
        } else {
          throw new Error("No JSON found in response");
        }
      } catch (parseError) {
        console.error("Failed to parse VLM response:", parseError);
        result = {
          matches: [],
          note: "Failed to parse model output",
          raw: response.substring(0, 500)
        };
      }
      
      // Validate and clean the result
      if (!result.matches || !Array.isArray(result.matches)) {
        result.matches = [];
      }
      
      // Sort matches by confidence if available
      if (result.matches.length > 0) {
        result.matches.sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
      }
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              matches: [],
              error: error.message
            }, null, 2)
          }
        ],
        isError: true
      };
    }
  }
);

// Health check tool
server.registerTool(
  "vision.health",
  {
    title: "Check Vision MCP health",
    description: "Verify Ollama connection and available models",
    inputSchema: z.object({})
  },
  async () => {
    try {
      // Check Ollama connection with GET request
      const response = await fetch(`http://${OLLAMA_HOST}:${OLLAMA_PORT}/api/tags`);
      
      if (!response.ok) {
        throw new Error(`Ollama not responding (status ${response.status})`);
      }
      
      const body = await response.text();
      const data = JSON.parse(body);
      const models = data.models || [];
      
      // Filter for vision models
      const visionModels = models.filter(m => 
        m.name.includes("vision") || 
        m.name.includes("qwen") || 
        m.name.includes("llava") || 
        m.name.includes("minicpm")
      );
      
      // Check for Tesseract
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
        content: [
          {
            type: "text",
            text: JSON.stringify({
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
                ocr_model: DEFAULT_OCR_MODEL,
                max_tokens: MAX_TOKENS
              }
            }, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              status: "error",
              error: error.message,
              ollama: {
                host: `${OLLAMA_HOST}:${OLLAMA_PORT}`,
                connected: false
              }
            }, null, 2)
          }
        ],
        isError: true
      };
    }
  }
);

// Start the server
await server.connect(transport);
console.error("Vision MCP Server started");