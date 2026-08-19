# FileShare WebRTC

> **Share files directly between browsers — fast, private, and peer-to-peer.**

FileShare WebRTC is a lightweight, browser-based peer-to-peer file sharing application built with **Python, Flask, Flask-SocketIO, JavaScript, and WebRTC**.

The application allows users to create temporary sharing rooms and exchange files directly between connected browsers.

The core architecture follows a simple principle:

> **The server coordinates the connection. The browsers transfer the data.**

The application server is primarily responsible for room management, real-time communication, and WebRTC signaling. Once the peer connection is established, file data is transferred through the WebRTC connection between the participating browsers.

---

# 🌐 Live Application

## Try FileShare Online

The application is publicly deployed and available directly from your browser.

### 🔗 Live URL

**https://fileshare-webrtc-abbas.onrender.com**

No installation is required to use the hosted version.

### How to Use

1. Open the application:
   
   **https://fileshare-webrtc-abbas.onrender.com**

2. Enter a room name.

3. Click **Create Room**.

4. Copy the generated room URL.

5. Share the room URL with the intended recipient.

6. The recipient opens the same room URL.

7. Once the browsers establish the peer connection, files can be transferred directly between them.

---

# 👨‍💻 Author

## Abbas Pithawala

**Software Engineer / Engineering Lead**

Designed and developed by **Abbas Pithawala**.

Copyright © 2026 Abbas Pithawala. All rights reserved.

---

# 📌 Overview

FileShare WebRTC is designed to provide a simple browser-based mechanism for sharing files between users without requiring traditional server-side file storage for the transferred data.

A user creates a room and receives a unique room URL.

Another user can open that URL and join the same room.

The application then uses Socket.IO for real-time signaling and WebRTC to establish a peer-to-peer connection.

### Core Concept

```text
User A
   |
   | Create Room
   v
Room URL
   |
   | Share URL
   v
User B
   |
   | Join Room
   v
WebRTC Connection
   |
   v
Peer-to-Peer File Transfer