# FileShare WebRTC

A lightweight, private, browser-based peer-to-peer file sharing application built with Flask, Socket.IO, and WebRTC.

FileShare allows users to create a temporary sharing room and exchange files directly between connected browsers without storing the transferred files on the application server.

---

## Author

**Abbas Pithawala**

Software Engineer / Engineering Lead

Copyright © 2026 Abbas Pithawala. All rights reserved.

---

## Overview

FileShare is designed around a simple principle:

> The server should coordinate the connection, not store the user's files.

A user creates a sharing room and receives a unique room URL. Other users can join the room through that URL.

Once peers are connected, WebRTC establishes a direct browser-to-browser connection for file transfer.

### Architecture

```text
                    FileShare Application
                           |
                           |
                    Flask + Socket.IO
                           |
                    Signaling / Room
                       Coordination
                           |
              +------------+------------+
              |                         |
              v                         v
        Browser A                 Browser B
              |                         |
              +---------- WebRTC -------+
                         |
                    DataChannel
                         |
                    File Transfer