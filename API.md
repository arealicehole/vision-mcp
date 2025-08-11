# Vision MCP API Reference

Complete API documentation for the Vision MCP Server tools and CLI commands.

## MCP Tools Reference

### `vision.describe`

Analyze screenshots and describe UI state, errors, or issues using vision language models.

**Input Schema:**
```typescript
interface DescribeInput {
  image_b64: string;           // Base64-encoded image (PNG/JPEG)
  prompt?: string;             // Analysis prompt (default: "Describe the UI and any visible errors...")
  model?: string;              // Ollama model (default: "llava:7b")
  max_tokens?: number;         // Max response tokens (default: 1024, max: 4096)
}
```

**Output:**
```typescript
interface DescribeOutput {
  content: [{
    type: "text";
    text: string;              // Analysis result
  }];
  isError?: boolean;           // True if error occurred
}
```

**Example Usage:**
```json
{
  "tool": "vision.describe",
  "arguments": {
    "image_b64": "iVBORw0KGgoAAAANSUhEU...",
    "prompt": "What errors or issues are visible in this UI?",
    "model": "llava:7b",
    "max_tokens": 512
  }
}
```

**Example Response:**
```json
{
  "content": [{
    "type": "text",
    "text": "The screenshot shows a web application with a login form. There is a red error message visible below the password field that reads 'Invalid credentials. Please try again.' The submit button appears to be disabled, and there's a loading spinner in the top-right corner indicating a pending request."
  }]
}
```

---

### `vision.ocr`

Extract text from images using vision language models or Tesseract OCR.

**Input Schema:**
```typescript
interface OCRInput {
  image_b64: string;           // Base64-encoded image
  engine?: "vlm" | "tesseract"; // OCR engine (default: "vlm")
  model?: string;              // Model for VLM OCR (default: "llava:7b")
  structured?: boolean;        // Return structured JSON (default: false)
}
```

**Output:**
```typescript
interface OCROutput {
  content: [{
    type: "text";
    text: string;              // Extracted text or JSON structure
  }];
  isError?: boolean;
}
```

**Example Usage (Simple Text):**
```json
{
  "tool": "vision.ocr",
  "arguments": {
    "image_b64": "iVBORw0KGgoAAAANSUhEU...",
    "engine": "tesseract"
  }
}
```

**Example Usage (Structured):**
```json
{
  "tool": "vision.ocr",
  "arguments": {
    "image_b64": "iVBORw0KGgoAAAANSUhEU...",
    "engine": "vlm",
    "structured": true
  }
}
```

**Example Response (Structured):**
```json
{
  "content": [{
    "type": "text",
    "text": "{\n  \"blocks\": [\n    {\"text\": \"Welcome to Dashboard\", \"type\": \"heading\"},\n    {\"text\": \"Please enter your credentials\", \"type\": \"label\"},\n    {\"text\": \"Username\", \"type\": \"label\"},\n    {\"text\": \"Password\", \"type\": \"label\"},\n    {\"text\": \"Login\", \"type\": \"button\"}\n  ]\n}"
  }]
}
```

---

### `vision.find_text`

Locate specific text in images and return approximate bounding boxes.

**Input Schema:**
```typescript
interface FindTextInput {
  image_b64: string;           // Base64-encoded image
  query: string;               // Text to search for
  model?: string;              // Ollama model (default: "llava:7b")
  fuzzy?: boolean;             // Allow fuzzy matching (default: true)
}
```

**Output:**
```typescript
interface FindTextOutput {
  content: [{
    type: "text";
    text: string;              // JSON with matches
  }];
  isError?: boolean;
}

interface MatchResult {
  matches: Array<{
    text: string;              // Exact text found
    confidence: number;        // Confidence score (0-1)
    bbox: {
      x: number;               // X coordinate (CSS pixels from top-left)
      y: number;               // Y coordinate
      width: number;           // Bounding box width
      height: number;          // Bounding box height
    };
  }>;
  note?: string;               // Additional notes
  error?: string;              // Error message if failed
}
```

**Example Usage:**
```json
{
  "tool": "vision.find_text",
  "arguments": {
    "image_b64": "iVBORw0KGgoAAAANSUhEU...",
    "query": "Submit",
    "fuzzy": false
  }
}
```

**Example Response:**
```json
{
  "content": [{
    "type": "text",
    "text": "{\n  \"matches\": [\n    {\n      \"text\": \"Submit\",\n      \"confidence\": 0.95,\n      \"bbox\": {\n        \"x\": 320,\n        \"y\": 450,\n        \"width\": 80,\n        \"height\": 35\n      }\n    }\n  ]\n}"
  }]
}
```

---

### `vision.health`

Check Ollama connection status and list available vision models.

**Input Schema:**
```typescript
interface HealthInput {
  // No parameters required
}
```

**Output:**
```typescript
interface HealthOutput {
  content: [{
    type: "text";
    text: string;              // JSON health status
  }];
  isError?: boolean;
}

interface HealthStatus {
  status: "healthy" | "error";
  ollama: {
    host: string;              // Ollama host:port
    connected: boolean;        // Connection status
    vision_models: string[];   // Available vision models
    total_models: number;      // Total models installed
  };
  tesseract: boolean;          // Tesseract availability
  defaults: {
    vision_model: string;      // Default vision model
    ocr_model: string;         // Default OCR model
    max_tokens: number;        // Default max tokens
  };
  error?: string;              // Error message if failed
}
```

**Example Response:**
```json
{
  "content": [{
    "type": "text",
    "text": "{\n  \"status\": \"healthy\",\n  \"ollama\": {\n    \"host\": \"127.0.0.1:11434\",\n    \"connected\": true,\n    \"vision_models\": [\"llava:7b\", \"minicpm-v:8b-2.6\"],\n    \"total_models\": 2\n  },\n  \"tesseract\": true,\n  \"defaults\": {\n    \"vision_model\": \"llava:7b\",\n    \"ocr_model\": \"llava:7b\",\n    \"max_tokens\": 1024\n  }\n}"
  }]
}
```

## CLI Reference

### `vlm describe`

Analyze images via command line.

**Usage:**
```bash
vlm describe --image <path> [options]
```

**Options:**
- `--image <path>` - Path to image file (required)
- `--prompt <text>` - Custom analysis prompt
- `--model <name>` - Ollama model to use
- `--max-tokens <n>` - Maximum response tokens

**Examples:**
```bash
# Basic analysis
vlm describe --image screenshot.png

# Custom prompt
vlm describe --image error.png --prompt "What error is shown?"

# Different model
vlm describe --image ui.png --model minicpm-v:8b-2.6
```

---

### `vlm ocr`

Extract text from images via command line.

**Usage:**
```bash
vlm ocr --image <path> [options]
```

**Options:**
- `--image <path>` - Path to image file (required)
- `--engine <type>` - OCR engine: "vlm" or "tesseract"
- `--model <name>` - Model for VLM OCR

**Examples:**
```bash
# VLM OCR
vlm ocr --image document.png

# Tesseract OCR
vlm ocr --image receipt.jpg --engine tesseract

# Specific model
vlm ocr --image form.png --model minicpm-v:8b-2.6
```

---

### `vlm find`

Find text in images via command line.

**Usage:**
```bash
vlm find --image <path> --query <text> [options]
```

**Options:**
- `--image <path>` - Path to image file (required)
- `--query <text>` - Text to search for (required)
- `--model <name>` - Ollama model to use
- `--fuzzy <bool>` - Allow fuzzy matching (true/false)

**Examples:**
```bash
# Find exact text
vlm find --image app.png --query "Login" --fuzzy false

# Fuzzy search
vlm find --image page.png --query "submit button"
```

---

### `vlm health`

Check system health via command line.

**Usage:**
```bash
vlm health
```

**Output:**
```json
{
  "status": "healthy",
  "ollama": {
    "host": "127.0.0.1:11434",
    "connected": true,
    "vision_models": ["llava:7b"],
    "total_models": 1
  },
  "tesseract": false,
  "defaults": {
    "vision_model": "llava:7b",
    "ocr_model": "llava:7b"
  }
}
```

## Error Handling

All tools return structured error responses when failures occur:

```typescript
interface ErrorResponse {
  content: [{
    type: "text";
    text: string;              // Error description
  }];
  isError: true;
}
```

**Common Error Cases:**
- **Ollama Connection Failed**: "Error: connect ECONNREFUSED 127.0.0.1:11434"
- **Model Not Found**: "Error: model 'model-name' not found"
- **Invalid Image**: "Error: Invalid image format or corrupted data"
- **Tesseract Missing**: "Error: Tesseract not installed"

## Environment Variables

Configure behavior via environment variables:

```bash
# Ollama connection
export OLLAMA_HOST=127.0.0.1
export OLLAMA_PORT=11434

# Default models
export VISION_MODEL=llava:7b
export OCR_MODEL=minicpm-v:8b-2.6

# Response limits
export MAX_TOKENS=1024
```

## Integration Patterns

### Error Detection Workflow
```
Screenshot → vision.describe → Check for errors → vision.ocr (if errors found) → Extract error text
```

### UI Automation Workflow
```
Screenshot → vision.find_text → Get coordinates → Click at location → Verify with vision.describe
```

### Form Validation Workflow
```
Fill form → Submit → vision.describe → Success/Error? → vision.ocr (extract specific messages)
```

## Rate Limiting & Performance

- **Concurrent Requests**: Vision MCP handles multiple simultaneous requests
- **Model Caching**: Ollama keeps models in memory after first use
- **GPU Memory**: Monitor with `nvidia-smi` - typical usage:
  - LLaVA 7B: ~4GB VRAM
  - MiniCPM-V 2.6: ~8GB VRAM
  - Processing time: 1-5 seconds per image depending on model and image size

## Best Practices

1. **Image Size**: Resize large images to 1600px max width for better performance
2. **Model Selection**: Use LLaVA for general analysis, MiniCPM-V for OCR
3. **Prompt Engineering**: Be specific about what you want to find
4. **Error Handling**: Always check `isError` field in responses
5. **Resource Management**: Monitor GPU memory usage with multiple models