#!/bin/bash
# Vision MCP Quick Setup Script

echo "🚀 Vision MCP Setup"
echo "=================="
echo ""

# Check if Ollama is installed
if ! command -v ollama &> /dev/null; then
    echo "❌ Ollama not found. Installing..."
    curl -fsSL https://ollama.com/install.sh | sh
    echo "✅ Ollama installed"
else
    echo "✅ Ollama is installed"
fi

# Start Ollama if not running
if ! curl -s http://localhost:11434/api/tags > /dev/null 2>&1; then
    echo "🔄 Starting Ollama service..."
    ollama serve > /dev/null 2>&1 &
    sleep 3
    
    if curl -s http://localhost:11434/api/tags > /dev/null 2>&1; then
        echo "✅ Ollama started"
    else
        echo "⚠️  Ollama failed to start. Try running manually: ollama serve"
    fi
else
    echo "✅ Ollama is running"
fi

# Check for vision models
echo ""
echo "📦 Checking models..."

if ollama list | grep -q "qwen2.5-vision"; then
    echo "✅ qwen2.5-vision model found"
else
    echo "🔄 Pulling qwen2.5-vision model (this will take a few minutes)..."
    ollama pull qwen2.5-vision:7b
    echo "✅ qwen2.5-vision model installed"
fi

# Optional: OCR model
echo ""
read -p "Install minicpm-v model for better OCR? (y/N): " -n 1 -r
echo ""
if [[ $REPLY =~ ^[Yy]$ ]]; then
    echo "🔄 Pulling minicpm-v model..."
    ollama pull minicpm-v:8b-2.6
    echo "✅ minicpm-v model installed"
fi

# Test the setup
echo ""
echo "🧪 Testing Vision MCP..."
cd /home/ice/vision-mcp
if ./vlm.mjs health | grep -q '"status": "healthy"'; then
    echo "✅ Vision MCP is working!"
else
    echo "⚠️  Vision MCP test failed. Check the output above."
fi

echo ""
echo "📝 To add to Claude Code, add this to ~/.claude.json:"
echo ""
cat << 'EOF'
"vision": {
  "type": "stdio",
  "command": "/home/ice/vision-mcp-wrapper.sh",
  "args": [],
  "env": {}
}
EOF

echo ""
echo "✨ Setup complete!"