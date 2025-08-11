# Vision MCP Integration Examples

## Quick Setup

```bash
# 1. Install Ollama if needed
curl -fsSL https://ollama.com/install.sh | sh

# 2. Start Ollama and pull model
ollama serve &
ollama pull qwen2.5-vision:7b

# 3. Install Vision MCP
cd /home/ice/vision-mcp
npm install

# 4. Test it works
./vlm.mjs health
```

## Add to Claude Code

Edit `~/.claude.json`:

```json
{
  "mcpServers": {
    // ... your existing servers ...
    "vision": {
      "type": "stdio",
      "command": "/home/ice/vision-mcp-wrapper.sh",
      "args": [],
      "env": {}
    }
  }
}
```

## Using with Your Existing MCP Servers

### With Electron CDP MCP

Add this helper to `/home/ice/electron-cdp-mcp/server.mjs`:

```javascript
// Add after your existing tools
server.registerTool(
  "browser_vision_check",
  {
    title: "Check page for errors with AI vision",
    description: "Screenshot page and analyze for errors/issues",
    inputSchema: z.object({
      selector: z.string().optional(),
      fullPage: z.boolean().default(false)
    })
  },
  async ({ selector, fullPage }) => {
    const page = await pickPage();
    
    // Take screenshot
    let b64;
    if (selector) {
      const el = await page.$(selector);
      if (!el) throw new Error(`Selector not found: ${selector}`);
      b64 = await el.screenshot({ type: "png", encoding: "base64" });
    } else {
      b64 = await page.screenshot({ type: "png", encoding: "base64", fullPage });
    }
    
    // Call vlm CLI
    const { execFile } = require("child_process");
    const fs = require("fs").promises;
    const tmpPath = `/tmp/electron-vision-${Date.now()}.png`;
    
    await fs.writeFile(tmpPath, Buffer.from(b64, "base64"));
    
    return new Promise((resolve, reject) => {
      execFile("/home/ice/vision-mcp/vlm.mjs", 
        ["describe", "--image", tmpPath, "--prompt", "Identify any errors, warnings, or issues"],
        (error, stdout) => {
          fs.unlink(tmpPath).catch(() => {});
          if (error) {
            reject(error);
          } else {
            try {
              const result = JSON.parse(stdout);
              resolve({ 
                content: [{ type: "text", text: result.text || stdout }] 
              });
            } catch {
              resolve({ 
                content: [{ type: "text", text: stdout }] 
              });
            }
          }
        }
      );
    });
  }
);
```

### With Selenium MCP

Add to your Selenium MCP wrapper:

```javascript
// In your Selenium MCP
server.registerTool(
  "selenium_vision_find_and_click",
  {
    title: "Find text and click it using vision",
    description: "Use AI to find text on page and click it",
    inputSchema: z.object({
      text: z.string().describe("Text to find and click")
    })
  },
  async ({ text }) => {
    // Take screenshot
    const screenshot = await driver.takeScreenshot();
    
    // Save temp file
    const fs = require("fs").promises;
    const { execFile } = require("child_process");
    const tmpPath = `/tmp/selenium-find-${Date.now()}.png`;
    await fs.writeFile(tmpPath, Buffer.from(screenshot, "base64"));
    
    // Find text with vision
    const findResult = await new Promise((resolve, reject) => {
      execFile("/home/ice/vision-mcp/vlm.mjs",
        ["find", "--image", tmpPath, "--query", text],
        (error, stdout) => {
          if (error) reject(error);
          else resolve(JSON.parse(stdout));
        }
      );
    });
    
    // Clean up
    await fs.unlink(tmpPath);
    
    // Click if found
    if (findResult.matches && findResult.matches.length > 0) {
      const match = findResult.matches[0];
      const { x, y, width, height } = match.bbox;
      
      // Click center of bounding box
      const actions = driver.actions({ async: true });
      await actions
        .move({ x: x + width/2, y: y + height/2 })
        .click()
        .perform();
      
      return {
        content: [{
          type: "text",
          text: `Clicked "${match.text}" at (${x + width/2}, ${y + height/2})`
        }]
      };
    }
    
    return {
      content: [{
        type: "text",
        text: `Text "${text}" not found on page`
      }]
    };
  }
);
```

### With Playwright (Docker)

In your Dockerfile:

```dockerfile
# Add to your Playwright Dockerfile
ENV OLLAMA_HOST=host.docker.internal
```

In docker-compose.yml:

```yaml
services:
  playwright:
    image: mcr.microsoft.com/playwright:v1.54.2-noble
    extra_hosts:
      - "host.docker.internal:host-gateway"
    environment:
      - OLLAMA_HOST=host.docker.internal
```

Then in Playwright code:

```javascript
// Direct Ollama call from container
async function analyzeWithVision(page, prompt = "Describe the page") {
  const screenshot = await page.screenshot({ encoding: "base64" });
  
  const response = await fetch("http://host.docker.internal:11434/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "qwen2.5-vision:7b",
      prompt: prompt,
      images: [screenshot],
      stream: false,
      options: { num_predict: 512 }
    })
  });
  
  const data = await response.json();
  return data.response;
}
```

## Claude Code Usage Examples

Once configured, you can use these in Claude:

```
# Basic vision analysis
Use vision.describe with the screenshot I just took

# OCR extraction  
Use vision.ocr on that image with tesseract engine

# Find and interact
Use vision.find_text to find "Submit" button
Then click at those coordinates

# Debug workflow
1. Navigate to login page with Electron
2. Fill in credentials
3. Click submit
4. Use browser_vision_check to see if there are errors
5. If errors found, use vision.ocr to extract exact error text
```

## Chaining Tools Example

```javascript
// In Claude conversation:
// 1. Take screenshot with browser tool
const screenshot = await browserTool.screenshot();

// 2. Analyze with vision
const analysis = await visionTool.describe({
  image_b64: screenshot,
  prompt: "Is there an error modal visible?"
});

// 3. If error, extract text
if (analysis.includes("error") || analysis.includes("modal")) {
  const text = await visionTool.ocr({
    image_b64: screenshot,
    engine: "tesseract"
  });
  
  // 4. Fix based on error
  console.log("Error found:", text);
}
```

## Performance Optimization

### For Electron CDP
```javascript
// Cache vision checks to avoid repeated analysis
const visionCache = new Map();

async function cachedVisionCheck(page, selector) {
  const key = `${page.url()}-${selector}`;
  if (visionCache.has(key)) {
    const cached = visionCache.get(key);
    if (Date.now() - cached.time < 5000) { // 5 second cache
      return cached.result;
    }
  }
  
  const result = await performVisionCheck(page, selector);
  visionCache.set(key, { result, time: Date.now() });
  return result;
}
```

### For High-Volume Selenium Tests
```bash
# Pre-pull models to avoid startup delay
ollama pull qwen2.5-vision:7b
ollama pull minicpm-v:8b-2.6

# Keep Ollama warm
curl http://localhost:11434/api/generate \
  -d '{"model":"qwen2.5-vision:7b","prompt":"test","keep_alive":"10m"}'
```

## Debugging

### Test from command line
```bash
# Test each component
ollama list  # Check models
./vlm.mjs health  # Check connection

# Test with real image
./vlm.mjs describe --image ~/Pictures/Screenshots/Screenshot*.png

# Test in MCP context
echo '{"image_b64":"'$(base64 -w0 test.png)'","prompt":"test"}' | \
  node vision-mcp.mjs
```

### Common Patterns

1. **Error Detection Pattern**
   ```
   Screenshot → vision.describe → Contains "error"? → vision.ocr → Extract message
   ```

2. **Element Location Pattern**
   ```
   Screenshot → vision.find_text → Get bbox → Calculate click point → Click
   ```

3. **Validation Pattern**
   ```
   Fill form → Submit → vision.describe → Check for "success" or "error"
   ```

4. **Monitoring Pattern**
   ```
   Loop: Screenshot → vision.describe → Log if changes detected
   ```