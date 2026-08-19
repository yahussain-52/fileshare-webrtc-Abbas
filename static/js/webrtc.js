/* ============================================================
   FILESHARE - WEBRTC CLIENT
   Direct Browser-to-Browser File Transfer

   Server responsibility:
       - Room management
       - WebRTC signaling only

   File responsibility:
       Browser A <---- WebRTC DataChannel ----> Browser B

   No file bytes are uploaded to Flask.
   ============================================================ */

(function () {

    "use strict";


    /* ========================================================
       CONFIGURATION
       ======================================================== */

    const configElement =
        document.getElementById("fileshare-config");

    let config = {};


    if (configElement) {

        try {

            config = JSON.parse(
                configElement.textContent
            );

        } catch (error) {

            console.error(
                "[WebRTC] Failed to parse configuration:",
                error
            );

        }

    }


    const roomId =
        config.roomId || null;


    if (!roomId) {

        console.warn(
            "[WebRTC] No room ID found."
        );

        return;

    }


    /* ========================================================
       WEBRTC CONFIGURATION
       ======================================================== */

    const RTC_CONFIGURATION = {

        iceServers: [

            {
                urls:
                    "stun:stun.l.google.com:19302"
            },

            {
                urls:
                    "stun:stun1.l.google.com:19302"
            },

            {
                urls:
                    "stun:stun2.l.google.com:19302"
            }

        ],

        iceCandidatePoolSize: 10

    };


    /* ========================================================
       FILE TRANSFER SETTINGS
       ======================================================== */

    /*
     * 64 KB chunks.
     */

    const CHUNK_SIZE =
        64 * 1024;


    /*
     * Pause sending when the WebRTC
     * DataChannel buffer reaches 4 MB.
     */

    const MAX_BUFFERED_AMOUNT =
        4 * 1024 * 1024;


    const BUFFER_LOW_THRESHOLD =
        512 * 1024;


    /*
     * Browser-side safety limit.
     *
     * Remember:
     * Received files are reconstructed in
     * browser memory in this v1 implementation.
     */

    const MAX_FILE_SIZE =
        1024 * 1024 * 1024;


    /* ========================================================
       STATE
       ======================================================== */

    let socket = null;

    let localSocketId = null;


    /*
     * RTCPeerConnection objects.
     *
     * Map:
     *
     * peerSocketId => RTCPeerConnection
     */

    const peerConnections =
        new Map();


    /*
     * RTCDataChannels.
     *
     * Map:
     *
     * peerSocketId => RTCDataChannel
     */

    const dataChannels =
        new Map();


    /*
     * Incoming transfers.
     *
     * Map:
     *
     * peerSocketId =>
     *      Map(
     *          transferId =>
     *          transfer
     *      )
     */

    const incomingTransfers =
        new Map();


    /*
     * Outgoing transfers.
     */

    const outgoingTransfers =
        new Map();


    /*
     * ICE candidates can arrive before
     * remoteDescription is installed.
     *
     * Keep them temporarily.
     */

    const pendingIceCandidates =
        new Map();


    /*
     * Prevent duplicate offers.
     */

    const offerInProgress =
        new Set();


    /* ========================================================
       DOM
       ======================================================== */

    const transferList =
        document.getElementById(
            "transferList"
        );


    const emptyFiles =
        document.getElementById(
            "emptyFiles"
        );


    const transferCount =
        document.getElementById(
            "transferCount"
        );


    const p2pStatus =
        document.getElementById(
            "p2pStatus"
        );


    /* ========================================================
       SOCKET LOOKUP
       ======================================================== */

    function getSocket() {

        if (
            window.FileShareRoom &&
            window.FileShareRoom.socket
        ) {

            return window.FileShareRoom.socket;

        }


        return null;
    }


    /* ========================================================
       TOAST
       ======================================================== */

    function showToast(message) {

        if (
            window.FileShareApp &&
            typeof window.FileShareApp.showToast ===
                "function"
        ) {

            window.FileShareApp.showToast(
                message
            );

            return;

        }


        if (
            window.FileShareRoom &&
            typeof window.FileShareRoom.showToast ===
                "function"
        ) {

            window.FileShareRoom.showToast(
                message
            );

            return;

        }


        console.log(
            "[WebRTC]",
            message
        );
    }


    /* ========================================================
       TRANSFER ID
       ======================================================== */

    function generateTransferId() {

        if (
            window.crypto &&
            typeof window.crypto.randomUUID ===
                "function"
        ) {

            return window.crypto.randomUUID();

        }


        return (
            "transfer_" +
            Date.now() +
            "_" +
            Math.random()
                .toString(36)
                .substring(2, 12)
        );
    }


    /* ========================================================
       FORMAT BYTES
       ======================================================== */

    function formatBytes(bytes) {

        if (
            !Number.isFinite(bytes) ||
            bytes <= 0
        ) {

            return "0 B";

        }


        const units = [
            "B",
            "KB",
            "MB",
            "GB",
            "TB"
        ];


        const index =
            Math.min(
                Math.floor(
                    Math.log(bytes) /
                    Math.log(1024)
                ),
                units.length - 1
            );


        const value =
            bytes /
            Math.pow(
                1024,
                index
            );


        return (
            value.toFixed(
                index === 0
                    ? 0
                    : 1
            ) +
            " " +
            units[index]
        );
    }


    /* ========================================================
       SAFE FILE NAME
       ======================================================== */

    function sanitizeFileName(name) {

        if (!name) {

            return "download";

        }


        return name
            .replace(
                /[\/\\:*?"<>|]/g,
                "_"
            )
            .substring(
                0,
                255
            );
    }


    /* ========================================================
       CREATE PEER CONNECTION
       ======================================================== */

    function createPeerConnection(
        remoteSocketId,
        shouldCreateDataChannel
    ) {

        if (!remoteSocketId) {

            return null;

        }


        if (
            localSocketId &&
            remoteSocketId ===
                localSocketId
        ) {

            return null;

        }


        /*
         * Reuse existing connection.
         */

        if (
            peerConnections.has(
                remoteSocketId
            )
        ) {

            const existingPeer =
                peerConnections.get(
                    remoteSocketId
                );


            if (
                shouldCreateDataChannel &&
                !dataChannels.has(
                    remoteSocketId
                )
            ) {

                const channel =
                    existingPeer.createDataChannel(
                        "fileshare",
                        {
                            ordered: true
                        }
                    );


                setupDataChannel(
                    remoteSocketId,
                    channel
                );

            }


            return existingPeer;

        }


        console.log(
            "[WebRTC] Creating peer connection:",
            remoteSocketId
        );


        const peer =
            new RTCPeerConnection(
                RTC_CONFIGURATION
            );


        peerConnections.set(
            remoteSocketId,
            peer
        );


        /* ====================================================
           ICE CANDIDATES
           ==================================================== */

        peer.addEventListener(
            "icecandidate",
            function (event) {

                if (!event.candidate) {

                    return;

                }


                if (
                    !socket ||
                    !socket.connected
                ) {

                    return;

                }


                socket.emit(
                    "webrtc:ice",
                    {

                        room_id:
                            roomId,

                        target_sid:
                            remoteSocketId,

                        candidate:
                            event.candidate.toJSON
                                ? event.candidate.toJSON()
                                : event.candidate

                    }
                );

            }
        );


        /* ====================================================
           CONNECTION STATE
           ==================================================== */

        peer.addEventListener(
            "connectionstatechange",
            function () {

                console.log(
                    "[WebRTC]",
                    remoteSocketId,
                    "connection:",
                    peer.connectionState
                );


                updateP2PStatus();


                switch (
                    peer.connectionState
                ) {

                    case "connected":

                        console.log(
                            "[WebRTC] Peer connected:",
                            remoteSocketId
                        );

                        break;


                    case "failed":

                        console.warn(
                            "[WebRTC] Peer connection failed:",
                            remoteSocketId
                        );


                        markPeerTransfersFailed(
                            remoteSocketId
                        );

                        break;


                    case "closed":

                        cleanupPeer(
                            remoteSocketId
                        );

                        break;

                }

            }
        );


        /* ====================================================
           ICE CONNECTION STATE
           ==================================================== */

        peer.addEventListener(
            "iceconnectionstatechange",
            function () {

                console.log(
                    "[WebRTC]",
                    remoteSocketId,
                    "ICE:",
                    peer.iceConnectionState
                );


                updateP2PStatus();

            }
        );


        /* ====================================================
           REMOTE DATA CHANNEL
           ==================================================== */

        peer.addEventListener(
            "datachannel",
            function (event) {

                console.log(
                    "[WebRTC] Remote DataChannel received:",
                    remoteSocketId
                );


                setupDataChannel(
                    remoteSocketId,
                    event.channel
                );

            }
        );


        /* ====================================================
           CREATE LOCAL DATA CHANNEL
           ==================================================== */

        if (
            shouldCreateDataChannel
        ) {

            const channel =
                peer.createDataChannel(
                    "fileshare",
                    {
                        ordered: true
                    }
                );


            setupDataChannel(
                remoteSocketId,
                channel
            );

        }


        return peer;
    }


    /* ========================================================
       DATA CHANNEL
       ======================================================== */

    function setupDataChannel(
        remoteSocketId,
        channel
    ) {

        if (!channel) {

            return;

        }


        /*
         * Replace old channel if needed.
         */

        const oldChannel =
            dataChannels.get(
                remoteSocketId
            );


        if (
            oldChannel &&
            oldChannel !== channel
        ) {

            try {

                oldChannel.close();

            } catch (error) {

                console.warn(
                    "[WebRTC] Could not close old channel:",
                    error
                );

            }

        }


        dataChannels.set(
            remoteSocketId,
            channel
        );


        channel.binaryType =
            "arraybuffer";


        channel.bufferedAmountLowThreshold =
            BUFFER_LOW_THRESHOLD;


        channel.addEventListener(
            "open",
            function () {

                console.log(
                    "[WebRTC] DataChannel OPEN:",
                    remoteSocketId
                );


                updateP2PStatus();


                window.dispatchEvent(
                    new CustomEvent(
                        "fileshare:p2p-connected",
                        {
                            detail: {

                                socketId:
                                    remoteSocketId

                            }
                        }
                    )
                );

            }
        );


        channel.addEventListener(
            "close",
            function () {

                console.log(
                    "[WebRTC] DataChannel CLOSED:",
                    remoteSocketId
                );


                if (
                    dataChannels.get(
                        remoteSocketId
                    ) === channel
                ) {

                    dataChannels.delete(
                        remoteSocketId
                    );

                }


                updateP2PStatus();

            }
        );


        channel.addEventListener(
            "error",
            function (error) {

                console.error(
                    "[WebRTC] DataChannel error:",
                    remoteSocketId,
                    error
                );


                updateP2PStatus();

            }
        );


        channel.addEventListener(
            "message",
            function (event) {

                handleIncomingMessage(
                    remoteSocketId,
                    event.data
                );

            }
        );


        updateP2PStatus();
    }


    /* ========================================================
       CREATE OFFER
       ======================================================== */

    async function createOffer(
        remoteSocketId
    ) {

        if (!remoteSocketId) {

            return;

        }


        if (
            remoteSocketId ===
            localSocketId
        ) {

            return;

        }


        /*
         * If the DataChannel is already open,
         * there is nothing to negotiate.
         */

        const existingChannel =
            dataChannels.get(
                remoteSocketId
            );


        if (
            existingChannel &&
            existingChannel.readyState ===
                "open"
        ) {

            return;

        }


        if (
            offerInProgress.has(
                remoteSocketId
            )
        ) {

            return;

        }


        offerInProgress.add(
            remoteSocketId
        );


        try {

            const peer =
                createPeerConnection(
                    remoteSocketId,
                    true
                );


            if (!peer) {

                return;

            }


            /*
             * Avoid creating another offer while
             * signaling is already in progress.
             */

            if (
                peer.signalingState !==
                "stable"
            ) {

                console.log(
                    "[WebRTC] Offer skipped; signaling state:",
                    peer.signalingState
                );

                return;

            }


            const offer =
                await peer.createOffer();


            await peer.setLocalDescription(
                offer
            );


            if (
                !socket ||
                !socket.connected
            ) {

                throw new Error(
                    "Signaling socket disconnected"
                );

            }


            socket.emit(
                "webrtc:offer",
                {

                    room_id:
                        roomId,

                    target_sid:
                        remoteSocketId,

                    offer:
                        peer.localDescription

                }
            );


            console.log(
                "[WebRTC] Offer sent:",
                remoteSocketId
            );

        } catch (error) {

            console.error(
                "[WebRTC] Failed creating offer:",
                remoteSocketId,
                error
            );

        } finally {

            offerInProgress.delete(
                remoteSocketId
            );

        }
    }


    /* ========================================================
       HANDLE OFFER
       ======================================================== */

    async function handleOffer(
        data
    ) {

        if (!data) {

            return;

        }


        const senderSocketId =
            data.sender_sid;


        if (
            !senderSocketId ||
            !data.offer
        ) {

            return;

        }


        console.log(
            "[WebRTC] Offer received:",
            senderSocketId
        );


        try {

            const peer =
                createPeerConnection(
                    senderSocketId,
                    false
                );


            if (!peer) {

                return;

            }


            await peer.setRemoteDescription(
                new RTCSessionDescription(
                    data.offer
                )
            );


            await flushPendingIceCandidates(
                senderSocketId
            );


            const answer =
                await peer.createAnswer();


            await peer.setLocalDescription(
                answer
            );


            socket.emit(
                "webrtc:answer",
                {

                    room_id:
                        roomId,

                    target_sid:
                        senderSocketId,

                    answer:
                        peer.localDescription

                }
            );


            console.log(
                "[WebRTC] Answer sent:",
                senderSocketId
            );

        } catch (error) {

            console.error(
                "[WebRTC] Failed handling offer:",
                senderSocketId,
                error
            );

        }
    }


    /* ========================================================
       HANDLE ANSWER
       ======================================================== */

    async function handleAnswer(
        data
    ) {

        if (!data) {

            return;

        }


        const senderSocketId =
            data.sender_sid;


        if (
            !senderSocketId ||
            !data.answer
        ) {

            return;

        }


        const peer =
            peerConnections.get(
                senderSocketId
            );


        if (!peer) {

            console.warn(
                "[WebRTC] No peer for answer:",
                senderSocketId
            );

            return;

        }


        try {

            if (
                peer.signalingState !==
                "have-local-offer"
            ) {

                console.warn(
                    "[WebRTC] Unexpected answer state:",
                    peer.signalingState
                );

                return;

            }


            await peer.setRemoteDescription(
                new RTCSessionDescription(
                    data.answer
                )
            );


            await flushPendingIceCandidates(
                senderSocketId
            );


            console.log(
                "[WebRTC] Answer accepted:",
                senderSocketId
            );

        } catch (error) {

            console.error(
                "[WebRTC] Failed handling answer:",
                senderSocketId,
                error
            );

        }
    }


    /* ========================================================
       HANDLE ICE CANDIDATE
       ======================================================== */

    async function handleIceCandidate(
        data
    ) {

        if (!data) {

            return;

        }


        const senderSocketId =
            data.sender_sid;


        const candidate =
            data.candidate;


        if (
            !senderSocketId ||
            !candidate
        ) {

            return;

        }


        const peer =
            peerConnections.get(
                senderSocketId
            );


        /*
         * Candidate may arrive before offer.
         */

        if (!peer) {

            queueIceCandidate(
                senderSocketId,
                candidate
            );

            return;

        }


        /*
         * Remote description must exist before
         * addIceCandidate on many browsers.
         */

        if (
            !peer.remoteDescription ||
            !peer.remoteDescription.type
        ) {

            queueIceCandidate(
                senderSocketId,
                candidate
            );

            return;

        }


        try {

            await peer.addIceCandidate(
                new RTCIceCandidate(
                    candidate
                )
            );

        } catch (error) {

            console.warn(
                "[WebRTC] ICE candidate rejected:",
                senderSocketId,
                error
            );

        }
    }


    /* ========================================================
       QUEUE ICE
       ======================================================== */

    function queueIceCandidate(
        remoteSocketId,
        candidate
    ) {

        if (
            !pendingIceCandidates.has(
                remoteSocketId
            )
        ) {

            pendingIceCandidates.set(
                remoteSocketId,
                []
            );

        }


        pendingIceCandidates
            .get(remoteSocketId)
            .push(candidate);
    }


    /* ========================================================
       FLUSH ICE
       ======================================================== */

    async function flushPendingIceCandidates(
        remoteSocketId
    ) {

        const peer =
            peerConnections.get(
                remoteSocketId
            );


        if (!peer) {

            return;

        }


        const candidates =
            pendingIceCandidates.get(
                remoteSocketId
            ) || [];


        pendingIceCandidates.delete(
            remoteSocketId
        );


        for (
            const candidate
            of candidates
        ) {

            try {

                await peer.addIceCandidate(
                    new RTCIceCandidate(
                        candidate
                    )
                );

            } catch (error) {

                console.warn(
                    "[WebRTC] Queued ICE candidate rejected:",
                    error
                );

            }

        }
    }


    /* ========================================================
       CLEANUP PEER
       ======================================================== */

    function cleanupPeer(
        remoteSocketId
    ) {

        if (!remoteSocketId) {

            return;

        }


        console.log(
            "[WebRTC] Cleaning peer:",
            remoteSocketId
        );


        const channel =
            dataChannels.get(
                remoteSocketId
            );


        if (channel) {

            try {

                channel.close();

            } catch (error) {

                console.warn(
                    "[WebRTC] Channel cleanup error:",
                    error
                );

            }

        }


        const peer =
            peerConnections.get(
                remoteSocketId
            );


        if (peer) {

            /*
             * Delete first so connectionstatechange
             * cannot recursively keep cleaning.
             */

            peerConnections.delete(
                remoteSocketId
            );


            try {

                peer.close();

            } catch (error) {

                console.warn(
                    "[WebRTC] Peer cleanup error:",
                    error
                );

            }

        }


        dataChannels.delete(
            remoteSocketId
        );


        pendingIceCandidates.delete(
            remoteSocketId
        );


        offerInProgress.delete(
            remoteSocketId
        );


        markPeerTransfersFailed(
            remoteSocketId
        );


        incomingTransfers.delete(
            remoteSocketId
        );


        updateP2PStatus();
    }


    /* ========================================================
       CLEAN ALL PEERS
       ======================================================== */

    function cleanupAllPeers() {

        const peerIds =
            Array.from(
                peerConnections.keys()
            );


        peerIds.forEach(
            function (peerId) {

                cleanupPeer(
                    peerId
                );

            }
        );


        pendingIceCandidates.clear();

        offerInProgress.clear();


        updateP2PStatus();
    }


    /* ========================================================
       CONTROL MESSAGE
       ======================================================== */

    function sendControlMessage(
        channel,
        payload
    ) {

        if (
            !channel ||
            channel.readyState !==
                "open"
        ) {

            throw new Error(
                "DataChannel is not open"
            );

        }


        channel.send(
            JSON.stringify(
                payload
            )
        );
    }


    /* ========================================================
       BINARY CHUNK ENCODING
       ========================================================

       Binary packet structure:

       [ 2 bytes transfer ID length ]
       [ transfer ID UTF-8 bytes    ]
       [ actual file chunk          ]

       This means every chunk knows which
       transfer it belongs to.

       ======================================================== */

    function createChunkPacket(
        transferId,
        chunkBuffer
    ) {

        const encoder =
            new TextEncoder();


        const transferIdBytes =
            encoder.encode(
                transferId
            );


        if (
            transferIdBytes.length >
            65535
        ) {

            throw new Error(
                "Transfer ID is too large"
            );

        }


        const packet =
            new Uint8Array(
                2 +
                transferIdBytes.length +
                chunkBuffer.byteLength
            );


        const view =
            new DataView(
                packet.buffer
            );


        view.setUint16(
            0,
            transferIdBytes.length
        );


        packet.set(
            transferIdBytes,
            2
        );


        packet.set(
            new Uint8Array(
                chunkBuffer
            ),
            2 +
            transferIdBytes.length
        );


        return packet.buffer;
    }


    /* ========================================================
       PARSE BINARY CHUNK
       ======================================================== */

    function parseChunkPacket(
        packetBuffer
    ) {

        if (
            !(packetBuffer instanceof ArrayBuffer)
        ) {

            return null;

        }


        if (
            packetBuffer.byteLength <
            3
        ) {

            return null;

        }


        const view =
            new DataView(
                packetBuffer
            );


        const transferIdLength =
            view.getUint16(0);


        if (
            transferIdLength <= 0
        ) {

            return null;

        }


        const dataStart =
            2 +
            transferIdLength;


        if (
            dataStart >
            packetBuffer.byteLength
        ) {

            return null;

        }


        const idBytes =
            new Uint8Array(
                packetBuffer,
                2,
                transferIdLength
            );


        const decoder =
            new TextDecoder();


        const transferId =
            decoder.decode(
                idBytes
            );


        const chunk =
            packetBuffer.slice(
                dataStart
            );


        return {

            transferId:
                transferId,

            chunk:
                chunk

        };
    }


    /* ========================================================
       INCOMING MESSAGE
       ======================================================== */

    async function handleIncomingMessage(
        remoteSocketId,
        data
    ) {

        /*
         * Control messages are JSON strings.
         */

        if (
            typeof data ===
            "string"
        ) {

            let message;


            try {

                message =
                    JSON.parse(data);

            } catch (error) {

                console.warn(
                    "[WebRTC] Invalid control message:",
                    error
                );

                return;

            }


            handleControlMessage(
                remoteSocketId,
                message
            );


            return;

        }


        /*
         * Binary data may arrive as
         * ArrayBuffer or Blob.
         */

        let buffer;


        if (
            data instanceof ArrayBuffer
        ) {

            buffer = data;

        } else if (
            data instanceof Blob
        ) {

            buffer =
                await data.arrayBuffer();

        } else {

            console.warn(
                "[WebRTC] Unsupported message type."
            );

            return;

        }


        const packet =
            parseChunkPacket(
                buffer
            );


        if (!packet) {

            console.warn(
                "[WebRTC] Invalid binary packet."
            );

            return;

        }


        handleFileChunk(
            remoteSocketId,
            packet.transferId,
            packet.chunk
        );
    }


    /* ========================================================
       CONTROL MESSAGE HANDLER
       ======================================================== */

    function handleControlMessage(
        remoteSocketId,
        message
    ) {

        if (
            !message ||
            typeof message.type !==
                "string"
        ) {

            return;

        }


        switch (
            message.type
        ) {

            case "file-start":

                handleFileStart(
                    remoteSocketId,
                    message
                );

                break;


            case "file-end":

                handleFileEnd(
                    remoteSocketId,
                    message
                );

                break;


            case "file-cancel":

                handleFileCancel(
                    remoteSocketId,
                    message
                );

                break;


            default:

                console.warn(
                    "[WebRTC] Unknown control message:",
                    message.type
                );

        }
    }


    /* ========================================================
       FILE START
       ======================================================== */

    function handleFileStart(
        remoteSocketId,
        message
    ) {

        if (
            !message.transferId ||
            !message.fileName
        ) {

            return;

        }


        const fileSize =
            Number(
                message.fileSize
            );


        if (
            !Number.isFinite(fileSize) ||
            fileSize < 0
        ) {

            return;

        }


        /*
         * Receiver also enforces size limit.
         */

        if (
            fileSize >
            MAX_FILE_SIZE
        ) {

            console.warn(
                "[WebRTC] Incoming file exceeds limit:",
                message.fileName
            );


            const channel =
                dataChannels.get(
                    remoteSocketId
                );


            if (
                channel &&
                channel.readyState ===
                    "open"
            ) {

                sendControlMessage(
                    channel,
                    {

                        type:
                            "file-cancel",

                        transferId:
                            message.transferId,

                        reason:
                            "File exceeds receiver limit"

                    }
                );

            }


            showToast(
                "Incoming file exceeds the 1 GB limit"
            );


            return;

        }


        if (
            !incomingTransfers.has(
                remoteSocketId
            )
        ) {

            incomingTransfers.set(
                remoteSocketId,
                new Map()
            );

        }


        const transfers =
            incomingTransfers.get(
                remoteSocketId
            );


        /*
         * Ignore duplicate transfer start.
         */

        if (
            transfers.has(
                message.transferId
            )
        ) {

            return;

        }


        const transfer = {

            transferId:
                message.transferId,

            fileName:
                sanitizeFileName(
                    message.fileName
                ),

            fileSize:
                fileSize,

            mimeType:
                message.mimeType ||
                "application/octet-stream",

            totalChunks:
                Number(
                    message.totalChunks
                ) || 0,

            receivedChunks:
                [],

            receivedBytes:
                0,

            receivedChunkCount:
                0,

            startedAt:
                Date.now(),

            ui:
                createTransferUI(
                    message.transferId,
                    message.fileName,
                    fileSize,
                    "receiving"
                )

        };


        transfers.set(
            message.transferId,
            transfer
        );


        console.log(
            "[WebRTC] Receiving file:",
            transfer.fileName,
            formatBytes(
                transfer.fileSize
            )
        );


        showToast(
            "Receiving " +
            transfer.fileName
        );


        updateTransferCount();
    }


    /* ========================================================
       FILE CHUNK
       ======================================================== */

    function handleFileChunk(
        remoteSocketId,
        transferId,
        chunkBuffer
    ) {

        const transfers =
            incomingTransfers.get(
                remoteSocketId
            );


        if (!transfers) {

            return;

        }


        const transfer =
            transfers.get(
                transferId
            );


        if (!transfer) {

            console.warn(
                "[WebRTC] Chunk for unknown transfer:",
                transferId
            );

            return;

        }


        /*
         * Prevent receiving beyond declared
         * file size.
         */

        if (
            transfer.receivedBytes +
            chunkBuffer.byteLength >
            transfer.fileSize
        ) {

            console.error(
                "[WebRTC] Incoming transfer exceeded declared size."
            );


            failTransferUI(
                transfer.ui,
                "Invalid transfer"
            );


            transfers.delete(
                transferId
            );


            return;

        }


        transfer.receivedChunks.push(
            chunkBuffer
        );


        transfer.receivedBytes +=
            chunkBuffer.byteLength;


        transfer.receivedChunkCount += 1;


        updateTransferProgress(
            transfer.ui,
            transfer.receivedBytes,
            transfer.fileSize
        );
    }


    /* ========================================================
       FILE END
       ======================================================== */

    function handleFileEnd(
        remoteSocketId,
        message
    ) {

        if (!message.transferId) {

            return;

        }


        const transfers =
            incomingTransfers.get(
                remoteSocketId
            );


        if (!transfers) {

            return;

        }


        const transfer =
            transfers.get(
                message.transferId
            );


        if (!transfer) {

            return;

        }


        /*
         * Verify number of bytes before
         * constructing the file.
         */

        if (
            transfer.receivedBytes !==
            transfer.fileSize
        ) {

            console.error(
                "[WebRTC] File size mismatch:",
                transfer.fileName,
                transfer.receivedBytes,
                transfer.fileSize
            );


            failTransferUI(
                transfer.ui,
                "Incomplete transfer"
            );


            transfers.delete(
                message.transferId
            );


            showToast(
                transfer.fileName +
                " transfer was incomplete"
            );


            return;

        }


        /*
         * Optional chunk-count verification.
         */

        if (
            transfer.totalChunks > 0 &&
            transfer.receivedChunkCount !==
                transfer.totalChunks
        ) {

            console.error(
                "[WebRTC] Chunk count mismatch:",
                transfer.fileName
            );


            failTransferUI(
                transfer.ui,
                "Incomplete transfer"
            );


            transfers.delete(
                message.transferId
            );


            return;

        }


        try {

            const blob =
                new Blob(
                    transfer.receivedChunks,
                    {
                        type:
                            transfer.mimeType
                    }
                );


            const downloadUrl =
                URL.createObjectURL(
                    blob
                );


            completeReceivedTransferUI(
                transfer.ui,
                downloadUrl,
                transfer.fileName
            );


            console.log(
                "[WebRTC] File received:",
                transfer.fileName
            );


            showToast(
                transfer.fileName +
                " received"
            );


            /*
             * Release chunk-array references.
             *
             * Blob keeps the file data alive until
             * its Object URL is revoked.
             */

            transfer.receivedChunks =
                [];


            transfers.delete(
                message.transferId
            );


            updateTransferCount();

        } catch (error) {

            console.error(
                "[WebRTC] Could not construct file:",
                error
            );


            failTransferUI(
                transfer.ui,
                "Failed"
            );


            transfers.delete(
                message.transferId
            );

        }
    }


    /* ========================================================
       FILE CANCEL
       ======================================================== */

    function handleFileCancel(
        remoteSocketId,
        message
    ) {

        if (!message.transferId) {

            return;

        }


        /*
         * Incoming transfer cancellation.
         */

        const incoming =
            incomingTransfers.get(
                remoteSocketId
            );


        if (
            incoming &&
            incoming.has(
                message.transferId
            )
        ) {

            const transfer =
                incoming.get(
                    message.transferId
                );


            failTransferUI(
                transfer.ui,
                message.reason ||
                "Cancelled"
            );


            incoming.delete(
                message.transferId
            );

        }


        /*
         * Outgoing transfer cancellation.
         */

        const outgoing =
            outgoingTransfers.get(
                message.transferId
            );


        if (outgoing) {

            outgoing.cancelled =
                true;


            failTransferUI(
                outgoing.ui,
                message.reason ||
                "Cancelled"
            );

        }


        updateTransferCount();
    }


    /* ========================================================
       SEND FILE TO PEER
       ======================================================== */

    async function sendFileToPeer(
        remoteSocketId,
        file
    ) {

        const channel =
            dataChannels.get(
                remoteSocketId
            );


        if (
            !channel ||
            channel.readyState !==
                "open"
        ) {

            throw new Error(
                "Peer DataChannel is not ready"
            );

        }


        if (
            file.size >
            MAX_FILE_SIZE
        ) {

            throw new Error(
                "File exceeds 1 GB limit"
            );

        }


        const transferId =
            generateTransferId();


        const totalChunks =
            file.size === 0
                ? 0
                : Math.ceil(
                    file.size /
                    CHUNK_SIZE
                );


        const ui =
            createTransferUI(
                transferId,
                file.name,
                file.size,
                "sending"
            );


        const transfer = {

            transferId:
                transferId,

            remoteSocketId:
                remoteSocketId,

            file:
                file,

            ui:
                ui,

            sentBytes:
                0,

            totalChunks:
                totalChunks,

            cancelled:
                false

        };


        outgoingTransfers.set(
            transferId,
            transfer
        );


        updateTransferCount();


        try {

            /*
             * Send file metadata first.
             */

            sendControlMessage(
                channel,
                {

                    type:
                        "file-start",

                    transferId:
                        transferId,

                    fileName:
                        file.name,

                    fileSize:
                        file.size,

                    mimeType:
                        file.type ||
                        "application/octet-stream",

                    totalChunks:
                        totalChunks

                }
            );


            /*
             * Empty files contain no chunks.
             */

            if (
                file.size > 0
            ) {

                for (
                    let offset = 0;
                    offset < file.size;
                    offset += CHUNK_SIZE
                ) {

                    if (
                        transfer.cancelled
                    ) {

                        throw new Error(
                            "Transfer cancelled"
                        );

                    }


                    if (
                        channel.readyState !==
                        "open"
                    ) {

                        throw new Error(
                            "Peer disconnected"
                        );

                    }


                    await waitForBuffer(
                        channel
                    );


                    const end =
                        Math.min(
                            offset +
                            CHUNK_SIZE,
                            file.size
                        );


                    const blobChunk =
                        file.slice(
                            offset,
                            end
                        );


                    const chunkBuffer =
                        await blobChunk.arrayBuffer();


                    const packet =
                        createChunkPacket(
                            transferId,
                            chunkBuffer
                        );


                    channel.send(
                        packet
                    );


                    transfer.sentBytes +=
                        chunkBuffer.byteLength;


                    updateTransferProgress(
                        ui,
                        transfer.sentBytes,
                        file.size
                    );


                    /*
                     * Yield occasionally so the browser
                     * UI remains responsive.
                     */

                    await yieldToBrowser();

                }

            }


            if (
                transfer.cancelled
            ) {

                throw new Error(
                    "Transfer cancelled"
                );

            }


            sendControlMessage(
                channel,
                {

                    type:
                        "file-end",

                    transferId:
                        transferId

                }
            );


            completeSendingTransferUI(
                ui
            );


            console.log(
                "[WebRTC] File sent:",
                file.name,
                "to",
                remoteSocketId
            );


            outgoingTransfers.delete(
                transferId
            );


            updateTransferCount();


            return true;

        } catch (error) {

            console.error(
                "[WebRTC] File transfer failed:",
                file.name,
                error
            );


            failTransferUI(
                ui,
                error.message ||
                "Failed"
            );


            outgoingTransfers.delete(
                transferId
            );


            updateTransferCount();


            throw error;

        }
    }


    /* ========================================================
       SEND FILE TO ALL CONNECTED PEERS
       ======================================================== */

    async function broadcastFile(
        file
    ) {

        if (!(file instanceof File)) {

            return;

        }


        if (
            file.size >
            MAX_FILE_SIZE
        ) {

            showToast(
                file.name +
                " exceeds the 1 GB limit"
            );

            return;

        }


        const openPeers =
            Array.from(
                dataChannels.entries()
            ).filter(
                function (entry) {

                    const channel =
                        entry[1];


                    return (
                        channel &&
                        channel.readyState ===
                            "open"
                    );

                }
            );


        if (
            openPeers.length === 0
        ) {

            showToast(
                "No P2P peer is connected yet"
            );

            return;

        }


        console.log(
            "[WebRTC] Sending",
            file.name,
            "to",
            openPeers.length,
            "peer(s)"
        );


        /*
         * v1:
         *
         * Send sequentially.
         *
         * This prevents a browser from trying to
         * push the same large file into several
         * DataChannel buffers simultaneously.
         */

        for (
            const [
                remoteSocketId
            ]
            of openPeers
        ) {

            try {

                await sendFileToPeer(
                    remoteSocketId,
                    file
                );

            } catch (error) {

                showToast(
                    "Failed sending " +
                    file.name +
                    " to one peer"
                );

            }

        }
    }


    /* ========================================================
       FILE SELECTION EVENT
       ======================================================== */

    window.addEventListener(
        "fileshare:files-selected",
        async function (event) {

            const files =
                event.detail &&
                Array.isArray(
                    event.detail.files
                )
                    ? event.detail.files
                    : [];


            if (
                files.length === 0
            ) {

                return;

            }


            for (
                const file
                of files
            ) {

                await broadcastFile(
                    file
                );

            }

        }
    );


    /* ========================================================
       BACKPRESSURE
       ======================================================== */

    function waitForBuffer(
        channel
    ) {

        if (
            channel.bufferedAmount <=
            MAX_BUFFERED_AMOUNT
        ) {

            return Promise.resolve();

        }


        return new Promise(
            function (
                resolve,
                reject
            ) {

                let resolved = false;


                const cleanup =
                    function () {

                        channel.removeEventListener(
                            "bufferedamountlow",
                            handleLow
                        );


                        channel.removeEventListener(
                            "close",
                            handleClose
                        );


                        channel.removeEventListener(
                            "error",
                            handleError
                        );

                    };


                const finish =
                    function () {

                        if (resolved) {

                            return;

                        }


                        resolved = true;

                        cleanup();

                        resolve();

                    };


                const fail =
                    function () {

                        if (resolved) {

                            return;

                        }


                        resolved = true;

                        cleanup();


                        reject(
                            new Error(
                                "DataChannel closed"
                            )
                        );

                    };


                const handleLow =
                    function () {

                        if (
                            channel.bufferedAmount <=
                            MAX_BUFFERED_AMOUNT
                        ) {

                            finish();

                        }

                    };


                const handleClose =
                    function () {

                        fail();

                    };


                const handleError =
                    function () {

                        fail();

                    };


                channel.addEventListener(
                    "bufferedamountlow",
                    handleLow
                );


                channel.addEventListener(
                    "close",
                    handleClose
                );


                channel.addEventListener(
                    "error",
                    handleError
                );


                /*
                 * Safety polling fallback.
                 */

                const check =
                    function () {

                        if (resolved) {

                            return;

                        }


                        if (
                            channel.readyState !==
                            "open"
                        ) {

                            fail();

                            return;

                        }


                        if (
                            channel.bufferedAmount <=
                            MAX_BUFFERED_AMOUNT
                        ) {

                            finish();

                            return;

                        }


                        setTimeout(
                            check,
                            50
                        );

                    };


                check();

            }
        );
    }


    /* ========================================================
       YIELD TO BROWSER
       ======================================================== */

    function yieldToBrowser() {

        return new Promise(
            function (resolve) {

                setTimeout(
                    resolve,
                    0
                );

            }
        );
    }


    /* ========================================================
       TRANSFER UI
       ======================================================== */

    function createTransferUI(
        transferId,
        fileName,
        fileSize,
        direction
    ) {

        if (!transferList) {

            return null;

        }


        if (emptyFiles) {

            emptyFiles.style.display =
                "none";

        }


        const item =
            document.createElement(
                "div"
            );


        item.className =
            "transfer-item";


        item.dataset.transferId =
            transferId;


        /* HEADER */

        const header =
            document.createElement(
                "div"
            );


        header.className =
            "transfer-header";


        const fileContainer =
            document.createElement(
                "div"
            );


        fileContainer.className =
            "transfer-file";


        const icon =
            document.createElement(
                "div"
            );


        icon.className =
            "transfer-file-icon";


        icon.innerHTML =
            direction === "sending"
                ? '<i class="fas fa-arrow-up"></i>'
                : '<i class="fas fa-arrow-down"></i>';


        const details =
            document.createElement(
                "div"
            );


        details.className =
            "transfer-file-details";


        const name =
            document.createElement(
                "div"
            );


        name.className =
            "transfer-file-name";


        name.textContent =
            fileName;


        const size =
            document.createElement(
                "div"
            );


        size.className =
            "transfer-size";


        size.textContent =
            formatBytes(
                fileSize
            );


        details.appendChild(
            name
        );


        details.appendChild(
            size
        );


        fileContainer.appendChild(
            icon
        );


        fileContainer.appendChild(
            details
        );


        const percentage =
            document.createElement(
                "div"
            );


        percentage.className =
            "transfer-percent";


        percentage.textContent =
            fileSize === 0
                ? "100%"
                : "0%";


        header.appendChild(
            fileContainer
        );


        header.appendChild(
            percentage
        );


        /* PROGRESS */

        const progressTrack =
            document.createElement(
                "div"
            );


        progressTrack.className =
            "progress-track";


        const progressBar =
            document.createElement(
                "div"
            );


        progressBar.className =
            "progress-bar";


        progressBar.style.width =
            fileSize === 0
                ? "100%"
                : "0%";


        progressTrack.appendChild(
            progressBar
        );


        /* FOOTER */

        const footer =
            document.createElement(
                "div"
            );


        footer.className =
            "transfer-footer";


        const status =
            document.createElement(
                "span"
            );


        status.className =
            "transfer-status";


        status.textContent =
            direction === "sending"
                ? "Sending..."
                : "Receiving...";


        footer.appendChild(
            status
        );


        item.appendChild(
            header
        );


        item.appendChild(
            progressTrack
        );


        item.appendChild(
            footer
        );


        transferList.prepend(
            item
        );


        updateTransferCount();


        return {

            item:
                item,

            percentage:
                percentage,

            progressBar:
                progressBar,

            footer:
                footer,

            status:
                status,

            objectUrl:
                null

        };
    }


    /* ========================================================
       TRANSFER PROGRESS
       ======================================================== */

    function updateTransferProgress(
        ui,
        currentBytes,
        totalBytes
    ) {

        if (!ui) {

            return;

        }


        let percentage;


        if (
            totalBytes === 0
        ) {

            percentage = 100;

        } else {

            percentage =
                Math.min(
                    100,
                    Math.max(
                        0,
                        (
                            currentBytes /
                            totalBytes
                        ) *
                        100
                    )
                );

        }


        if (ui.percentage) {

            ui.percentage.textContent =
                Math.round(
                    percentage
                ) +
                "%";

        }


        if (ui.progressBar) {

            ui.progressBar.style.width =
                percentage +
                "%";

        }
    }


    /* ========================================================
       RECEIVED TRANSFER COMPLETE
       ======================================================== */

    function completeReceivedTransferUI(
        ui,
        downloadUrl,
        fileName
    ) {

        if (!ui) {

            return;

        }


        updateTransferProgress(
            ui,
            1,
            1
        );


        if (ui.status) {

            ui.status.textContent =
                "Ready to download";

        }


        ui.item.classList.add(
            "transfer-complete"
        );


        ui.objectUrl =
            downloadUrl;


        const downloadButton =
            document.createElement(
                "button"
            );


        downloadButton.type =
            "button";


        downloadButton.className =
            "transfer-action";


        downloadButton.innerHTML =
            '<i class="fas fa-download"></i> Download';


        downloadButton.addEventListener(
            "click",
            function () {

                const anchor =
                    document.createElement(
                        "a"
                    );


                anchor.href =
                    downloadUrl;


                anchor.download =
                    fileName;


                document.body.appendChild(
                    anchor
                );


                anchor.click();


                anchor.remove();

            }
        );


        ui.footer.appendChild(
            downloadButton
        );
    }


    /* ========================================================
       SENT TRANSFER COMPLETE
       ======================================================== */

    function completeSendingTransferUI(
        ui
    ) {

        if (!ui) {

            return;

        }


        updateTransferProgress(
            ui,
            1,
            1
        );


        if (ui.status) {

            ui.status.textContent =
                "Sent successfully";

        }


        ui.item.classList.add(
            "transfer-complete"
        );
    }


    /* ========================================================
       TRANSFER FAILED
       ======================================================== */

    function failTransferUI(
        ui,
        message
    ) {

        if (!ui) {

            return;

        }


        if (ui.status) {

            ui.status.textContent =
                message ||
                "Transfer failed";

        }


        ui.item.classList.add(
            "transfer-failed"
        );
    }


    /* ========================================================
       MARK PEER TRANSFERS FAILED
       ======================================================== */

    function markPeerTransfersFailed(
        remoteSocketId
    ) {

        for (
            const [
                transferId,
                transfer
            ]
            of outgoingTransfers
        ) {

            if (
                transfer.remoteSocketId ===
                remoteSocketId
            ) {

                transfer.cancelled =
                    true;


                failTransferUI(
                    transfer.ui,
                    "Peer disconnected"
                );


                outgoingTransfers.delete(
                    transferId
                );

            }

        }


        const incoming =
            incomingTransfers.get(
                remoteSocketId
            );


        if (incoming) {

            for (
                const transfer
                of incoming.values()
            ) {

                failTransferUI(
                    transfer.ui,
                    "Peer disconnected"
                );

            }

        }


        updateTransferCount();
    }


    /* ========================================================
       TRANSFER COUNT
       ======================================================== */

    function updateTransferCount() {

        if (!transferCount) {

            return;

        }


        if (!transferList) {

            transferCount.textContent =
                "0";

            return;

        }


        const items =
            transferList.querySelectorAll(
                ".transfer-item"
            );


        transferCount.textContent =
            String(
                items.length
            );


        if (
            emptyFiles &&
            items.length === 0
        ) {

            emptyFiles.style.display =
                "";

        }
    }


    /* ========================================================
       P2P STATUS
       ======================================================== */

    function updateP2PStatus() {

        if (!p2pStatus) {

            return;

        }


        let openChannels = 0;

        let connectingPeers = 0;


        for (
            const channel
            of dataChannels.values()
        ) {

            if (
                channel.readyState ===
                "open"
            ) {

                openChannels += 1;

            } else if (
                channel.readyState ===
                "connecting"
            ) {

                connectingPeers += 1;

            }

        }


        if (
            openChannels > 0
        ) {

            p2pStatus.classList.add(
                "connected"
            );


            p2pStatus.textContent =
                openChannels +
                (
                    openChannels === 1
                        ? " P2P peer"
                        : " P2P peers"
                );


            return;

        }


        p2pStatus.classList.remove(
            "connected"
        );


        if (
            connectingPeers > 0 ||
            peerConnections.size > 0
        ) {

            p2pStatus.textContent =
                "Connecting P2P...";

            return;

        }


        p2pStatus.textContent =
            "Waiting for peer";
    }


    /* ========================================================
       EXISTING PEERS AVAILABLE
       ========================================================

       room.js dispatches this after room:joined.

       The NEW browser initiates offers to all
       browsers that were already in the room.

       This gives us deterministic negotiation:

       A joins -> no peers

       B joins -> peers [A]
                 B sends offer to A

       C joins -> peers [A, B]
                 C sends offers to A and B

       ======================================================== */

    window.addEventListener(
        "fileshare:peers-available",
        function (event) {

            const peerIds =
                event.detail &&
                Array.isArray(
                    event.detail.peers
                )
                    ? event.detail.peers
                    : [];


            console.log(
                "[WebRTC] Existing peers:",
                peerIds
            );


            peerIds.forEach(
                function (peerSocketId) {

                    createOffer(
                        peerSocketId
                    );

                }
            );

        }
    );


    /* ========================================================
       NEW PEER JOINED
       ========================================================

       Existing users DO NOT initiate an offer here.

       The new browser already receives existing peers
       and creates offers itself.

       This avoids offer collision / glare.

       ======================================================== */

    window.addEventListener(
        "fileshare:peer-joined",
        function (event) {

            const socketId =
                event.detail &&
                event.detail.socketId;


            if (!socketId) {

                return;

            }


            console.log(
                "[WebRTC] New peer announced:",
                socketId
            );


            /*
             * Do not createOffer() here.
             *
             * The joining browser is responsible
             * for initiating the connection.
             */

            updateP2PStatus();

        }
    );


    /* ========================================================
       PEER LEFT
       ======================================================== */

    window.addEventListener(
        "fileshare:peer-left",
        function (event) {

            const socketId =
                event.detail &&
                event.detail.socketId;


            if (!socketId) {

                return;

            }


            cleanupPeer(
                socketId
            );

        }
    );


    /* ========================================================
       ROOM JOINED
       ======================================================== */

    window.addEventListener(
        "fileshare:room-joined",
        function (event) {

            if (
                event.detail &&
                event.detail.socketId
            ) {

                localSocketId =
                    event.detail.socketId;

            }


            console.log(
                "[WebRTC] Room ready:",
                roomId,
                "socket:",
                localSocketId
            );


            updateP2PStatus();

        }
    );


    /* ========================================================
       SIGNALING DISCONNECTED
       ======================================================== */

    window.addEventListener(
        "fileshare:socket-disconnected",
        function () {

            console.warn(
                "[WebRTC] Signaling disconnected."
            );


            /*
             * The Socket.IO reconnect gets a new SID.
             *
             * Old peer mappings use the old SID, so
             * destroy them and allow room.js to rebuild
             * everything after room:joined.
             */

            cleanupAllPeers();


            localSocketId =
                null;

        }
    );


    /* ========================================================
       SOCKET SIGNALING EVENTS
       ======================================================== */

    function initializeSocketEvents() {

        const attempt =
            function () {

                socket =
                    getSocket();


                if (!socket) {

                    setTimeout(
                        attempt,
                        50
                    );

                    return;

                }


                console.log(
                    "[WebRTC] Signaling socket found."
                );


                /*
                 * Prevent duplicate handlers if this
                 * function somehow runs more than once.
                 */

                socket.off(
                    "webrtc:offer"
                );


                socket.off(
                    "webrtc:answer"
                );


                socket.off(
                    "webrtc:ice"
                );


                socket.on(
                    "webrtc:offer",
                    handleOffer
                );


                socket.on(
                    "webrtc:answer",
                    handleAnswer
                );


                socket.on(
                    "webrtc:ice",
                    handleIceCandidate
                );


                if (
                    socket.connected
                ) {

                    localSocketId =
                        socket.id;

                }


                console.log(
                    "[WebRTC] Signaling handlers ready."
                );

            };


        attempt();
    }


    /* ========================================================
       PAGE EXIT CLEANUP
       ======================================================== */

    window.addEventListener(
        "beforeunload",
        function () {

            /*
             * Revoke generated Blob URLs.
             */

            if (transferList) {

                const items =
                    transferList.querySelectorAll(
                        ".transfer-item"
                    );


                items.forEach(
                    function (item) {

                        /*
                         * UI object references aren't directly
                         * available here, so final cleanup is
                         * primarily handled by page destruction.
                         */

                        void item;

                    }
                );

            }


            cleanupAllPeers();

        }
    );


    /* ========================================================
       PUBLIC API
       ======================================================== */

    window.FileShareWebRTC = {

        sendFile:
            broadcastFile,


        getPeers:
            function () {

                return Array.from(
                    peerConnections.keys()
                );

            },


        getConnectedPeers:
            function () {

                return Array.from(
                    dataChannels.entries()
                )
                    .filter(
                        function (entry) {

                            return (
                                entry[1] &&
                                entry[1].readyState ===
                                    "open"
                            );

                        }
                    )
                    .map(
                        function (entry) {

                            return entry[0];

                        }
                    );

            },


        getConnectionState:
            function (remoteSocketId) {

                const peer =
                    peerConnections.get(
                        remoteSocketId
                    );


                return peer
                    ? peer.connectionState
                    : null;

            },


        getChannelState:
            function (remoteSocketId) {

                const channel =
                    dataChannels.get(
                        remoteSocketId
                    );


                return channel
                    ? channel.readyState
                    : null;

            },


        reconnectPeer:
            function (remoteSocketId) {

                cleanupPeer(
                    remoteSocketId
                );


                return createOffer(
                    remoteSocketId
                );

            }

    };


    /* ========================================================
       START
       ======================================================== */

    updateP2PStatus();

    initializeSocketEvents();


})();