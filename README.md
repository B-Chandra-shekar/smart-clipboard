# Smart Clipboard Manager

A lightweight desktop clipboard manager that auto-detects and categorizes your clipboard content.

## Features

- **Auto-detection**: Identifies content type (text, code, URLs, images, sensitive data)
- **Language detection**: Recognizes JS/TS, Python, SQL, HTML, CSS, JSON, Shell
- **Categories**: Filter by Text, Code, Links, Images, Snippets, Sensitive
- **Pin items**: Keep important clips from being cleared
- **Search**: Full-text search across clipboard history
- **Sensitive blur**: OTPs, emails, and phone numbers are blurred until hover
- **200-item history**: Keeps your last 200 clipboard entries

## Setup

```bash
cd smart-clipboard
npm install
npm start
```

## Usage

- Copy anything — it appears automatically
- Click an item to re-copy it
- Pin items to keep them when clearing
- Use tabs to filter by content type
- Search to find past clips
- Hover over sensitive items to reveal them
