/* ============================================================
   FILESHARE - ROOM CLIENT
   ============================================================ */

(function () {

    "use strict";


    /* ========================================================
       CONFIGURATION
       ======================================================== */

    const configElement =
        document.getElementById(
            "fileshare-config"
        );


    let config = {};


    if (configElement) {

        try {

            config =
                JSON.parse(
                    configElement.textContent
                );

        } catch (error) {

            console.error(
                "[Room] Failed to parse configuration:",
                error
            );

        }

    }


    const roomId =
        config.roomId || null;


    const initialSnippet =
        config.initialSnippet || "";


    if (!roomId) {

        console.warn(
            "[Room] No room ID found."
        );

        return;
    }


    /* ========================================================
       STATE
       ======================================================== */

    let socket = null;

    let connected = false;

    let joined = false;

    let reconnecting = false;

    let textUpdateTimer = null;

    let suppressTextUpdate = false;


    /*
     * Peers currently known by the room.
     *
     * {
     *     socketId: true
     * }
     */

    const peers =
        new Set();


    /*
     * Unique browser identifier.
     *
     * This is NOT used for authentication.
     * It simply identifies this browser instance
     * inside the room.
     */

    const USER_ID_KEY =
        "fileshare_user_id";


    /* ========================================================
       USER ID
       ======================================================== */

    function getUserId() {

        let userId =
            sessionStorage.getItem(
                USER_ID_KEY
            );


        if (userId) {

            return userId;
        }


        if (
            window.crypto &&
            typeof window.crypto.randomUUID ===
                "function"
        ) {

            userId =
                window.crypto.randomUUID();

        } else {

            userId =
                "user_" +
                Date.now() +
                "_" +
                Math.random()
                    .toString(36)
                    .substring(2, 10);

        }


        sessionStorage.setItem(
            USER_ID_KEY,
            userId
        );


        return userId;
    }


    const userId =
        getUserId();


    /* ========================================================
       DOM
       ======================================================== */

    const snippetTextarea =
        document.getElementById(
            "snippetTextarea"
        );


    const snippetDisplay =
        document.getElementById(
            "snippetDisplay"
        );


    const textSaveStatus =
        document.getElementById(
            "textSaveStatus"
        );


    const textLiveIndicator =
        document.getElementById(
            "textLiveIndicator"
        );


    const connectionStatus =
        document.getElementById(
            "connectionStatus"
        );


    const connectionDot =
        document.getElementById(
            "connectionDot"
        );


    const connectionText =
        document.getElementById(
            "connectionText"
        );


    const userCountNumber =
        document.getElementById(
            "userCountNumber"
        );


    const p2pStatus =
        document.getElementById(
            "p2pStatus"
        );


    /* ========================================================
       SOCKET INITIALIZATION
       ======================================================== */

    function initializeSocket() {

        if (
            typeof io !==
            "function"
        ) {

            console.error(
                "[Room] Socket.IO client not loaded."
            );

            setConnectionStatus(
                "error"
            );

            return;
        }


        /*
         * Connect to the same origin.
         *
         * This works locally and on Render.
         */

        socket =
            io(
                {
                    transports: [
                        "websocket",
                        "polling"
                    ],

                    reconnection:
                        true,

                    reconnectionAttempts:
                        Infinity,

                    reconnectionDelay:
                        1000,

                    reconnectionDelayMax:
                        5000
                }
            );


        /*
         * Make the socket accessible to
         * webrtc.js.
         */

        window.FileShareRoom =
            window.FileShareRoom || {};


        window.FileShareRoom.socket =
            socket;


        window.FileShareRoom.roomId =
            roomId;


        window.FileShareRoom.userId =
            userId;


        /* ====================================================
           CONNECT
        ==================================================== */

        socket.on(
            "connect",
            function () {

                connected = true;

                reconnecting = false;


                console.log(
                    "[Room] Connected:",
                    socket.id
                );


                setConnectionStatus(
                    "connected"
                );


                joinCurrentRoom();

            }
        );


        /* ====================================================
           DISCONNECT
        ==================================================== */

        socket.on(
            "disconnect",
            function (reason) {

                connected = false;

                joined = false;


                console.warn(
                    "[Room] Disconnected:",
                    reason
                );


                setConnectionStatus(
                    "disconnected"
                );


                /*
                 * WebRTC connections will eventually
                 * close as well. Tell webrtc.js that
                 * signaling disappeared.
                 */

                window.dispatchEvent(
                    new CustomEvent(
                        "fileshare:socket-disconnected",
                        {
                            detail: {
                                reason:
                                    reason
                            }
                        }
                    )
                );

            }
        );


        /* ====================================================
           RECONNECT ATTEMPT
        ==================================================== */

        socket.io.on(
            "reconnect_attempt",
            function (attempt) {

                reconnecting = true;


                console.log(
                    "[Room] Reconnect attempt:",
                    attempt
                );


                setConnectionStatus(
                    "reconnecting"
                );

            }
        );


        /* ====================================================
           RECONNECT
        ==================================================== */

        socket.io.on(
            "reconnect",
            function () {

                console.log(
                    "[Room] Reconnected"
                );


                reconnecting = false;

            }
        );


        /* ====================================================
           RECONNECT ERROR
        ==================================================== */

        socket.io.on(
            "reconnect_error",
            function (error) {

                console.warn(
                    "[Room] Reconnect error:",
                    error
                );


                setConnectionStatus(
                    "reconnecting"
                );

            }
        );


        /* ====================================================
           ROOM JOINED
        ==================================================== */

        socket.on(
            "room:joined",
            function (data) {

                handleRoomJoined(
                    data
                );

            }
        );


        /* ====================================================
           USER JOINED
        ==================================================== */

        socket.on(
            "room:user_joined",
            function (data) {

                handleUserJoined(
                    data
                );

            }
        );


        /* ====================================================
           USER LEFT
        ==================================================== */

        socket.on(
            "room:user_left",
            function (data) {

                handleUserLeft(
                    data
                );

            }
        );


        /* ====================================================
           ROOM ERROR
        ==================================================== */

        socket.on(
            "room:error",
            function (data) {

                const message =
                    data &&
                    data.message
                        ? data.message
                        : "Room error";


                console.error(
                    "[Room] Error:",
                    message
                );


                showToast(
                    message
                );


                setConnectionStatus(
                    "error"
                );

            }
        );


        /* ====================================================
           LIVE SNIPPET
        ==================================================== */

        socket.on(
            "snippet:update",
            function (data) {

                handleRemoteSnippet(
                    data
                );

            }
        );

    }


    /* ========================================================
       JOIN CURRENT ROOM
       ======================================================== */

    function joinCurrentRoom() {

        if (!socket) {
            return;
        }


        if (!connected) {
            return;
        }


        console.log(
            "[Room] Joining:",
            roomId
        );


        socket.emit(
            "room:join",
            {

                room_id:
                    roomId,

                user_id:
                    userId

            }
        );

    }


    /* ========================================================
       ROOM JOINED HANDLER
       ======================================================== */

    function handleRoomJoined(
        data
    ) {

        if (!data) {
            return;
        }


        joined = true;


        /*
         * Server may return a new socket ID
         * after reconnect.
         */

        if (
            data.socket_id
        ) {

            window.FileShareRoom.socketId =
                data.socket_id;

        }


        /*
         * Update active user count.
         */

        updateUserCount(
            data.active_users
        );


        /*
         * Apply server's current snippet.
         */

        if (
            typeof data.snippet ===
            "string"
        ) {

            setSnippetFromRemote(
                data.snippet
            );

        } else if (
            typeof initialSnippet ===
            "string"
        ) {

            setSnippetFromRemote(
                initialSnippet
            );

        }


        /*
         * Register existing peers.
         */

        peers.clear();


        const existingPeers =
            Array.isArray(
                data.peers
            )
                ? data.peers
                : [];


        existingPeers.forEach(
            function (peerSocketId) {

                if (
                    peerSocketId &&
                    peerSocketId !==
                        socket.id
                ) {

                    peers.add(
                        peerSocketId
                    );

                }

            }
        );


        console.log(
            "[Room] Joined:",
            roomId
        );


        console.log(
            "[Room] Existing peers:",
            Array.from(peers)
        );


        setConnectionStatus(
            "connected"
        );


        /*
         * Tell other application components
         * that the room is ready.
         */

        window.dispatchEvent(
            new CustomEvent(
                "fileshare:room-joined",
                {
                    detail: {

                        roomId:
                            roomId,

                        socketId:
                            socket.id,

                        activeUsers:
                            data.active_users,

                        peers:
                            Array.from(
                                peers
                            )

                    }
                }
            )
        );


        /*
         * CRITICAL:
         *
         * Tell WebRTC to create connections
         * to the existing peers.
         */

        window.dispatchEvent(
            new CustomEvent(
                "fileshare:peers-available",
                {
                    detail: {

                        peers:
                            Array.from(
                                peers
                            )

                    }
                }
            )
        );


        updateP2PStatus();
    }


    /* ========================================================
       USER JOINED HANDLER
       ======================================================== */

    function handleUserJoined(
        data
    ) {

        if (!data) {
            return;
        }


        const socketId =
            data.socket_id;


        if (!socketId) {
            return;
        }


        /*
         * Never add ourselves.
         */

        if (
            socketId ===
            socket.id
        ) {

            return;
        }


        peers.add(
            socketId
        );


        updateUserCount(
            data.active_users
        );


        console.log(
            "[Room] User joined:",
            socketId
        );


        /*
         * New peer connection should be
         * initiated by WebRTC.
         */

        window.dispatchEvent(
            new CustomEvent(
                "fileshare:peer-joined",
                {
                    detail: {

                        socketId:
                            socketId,

                        userId:
                            data.user_id ||
                            null

                    }
                }
            )
        );


        updateP2PStatus();
    }


    /* ========================================================
       USER LEFT HANDLER
       ======================================================== */

    function handleUserLeft(
        data
    ) {

        if (!data) {
            return;
        }


        const socketId =
            data.socket_id;


        if (!socketId) {
            return;
        }


        peers.delete(
            socketId
        );


        updateUserCount(
            data.active_users
        );


        console.log(
            "[Room] User left:",
            socketId
        );


        /*
         * Tell WebRTC to destroy its
         * connection to this peer.
         */

        window.dispatchEvent(
            new CustomEvent(
                "fileshare:peer-left",
                {
                    detail: {

                        socketId:
                            socketId

                    }
                }
            )
        );


        updateP2PStatus();
    }


    /* ========================================================
       USER COUNT
       ======================================================== */

    function updateUserCount(
        count
    ) {

        const numericCount =
            Number(count);


        if (
            userCountNumber
        ) {

            userCountNumber.textContent =
                Number.isFinite(
                    numericCount
                )
                    ? numericCount
                    : 0;

        }


        updateP2PStatus();
    }


    /* ========================================================
       CONNECTION STATUS
       ======================================================== */

    function setConnectionStatus(
        status
    ) {

        if (!connectionStatus) {
            return;
        }


        connectionStatus.classList.remove(
            "online",
            "offline",
            "connecting",
            "error"
        );


        if (connectionDot) {

            connectionDot.classList.remove(
                "online",
                "offline",
                "connecting",
                "error"
            );

        }


        switch (status) {

            case "connected":

                connectionStatus.classList.add(
                    "online"
                );


                if (connectionDot) {

                    connectionDot.classList.add(
                        "online"
                    );

                }


                if (connectionText) {

                    connectionText.textContent =
                        "Connected";

                }

                break;


            case "reconnecting":

                connectionStatus.classList.add(
                    "connecting"
                );


                if (connectionDot) {

                    connectionDot.classList.add(
                        "connecting"
                    );

                }


                if (connectionText) {

                    connectionText.textContent =
                        "Reconnecting...";

                }

                break;


            case "disconnected":

                connectionStatus.classList.add(
                    "offline"
                );


                if (connectionDot) {

                    connectionDot.classList.add(
                        "offline"
                    );

                }


                if (connectionText) {

                    connectionText.textContent =
                        "Disconnected";

                }

                break;


            case "error":

                connectionStatus.classList.add(
                    "error"
                );


                if (connectionDot) {

                    connectionDot.classList.add(
                        "error"
                    );

                }


                if (connectionText) {

                    connectionText.textContent =
                        "Connection Error";

                }

                break;

        }

    }


    /* ========================================================
       LIVE TEXT INITIALIZATION
       ======================================================== */

    function initializeSnippet() {

        if (!snippetTextarea) {
            return;
        }


        /*
         * Initial preview.
         */

        updateSnippetDisplay(
            snippetTextarea.value
        );


        /*
         * Local typing.
         */

        snippetTextarea.addEventListener(
            "input",
            function () {

                const text =
                    snippetTextarea.value;


                updateSnippetDisplay(
                    text
                );


                setTextStatus(
                    "Typing..."
                );


                scheduleSnippetUpdate(
                    text
                );

            }
        );

    }


    /* ========================================================
       DEBOUNCED SNIPPET UPDATE
       ======================================================== */

    function scheduleSnippetUpdate(
        text
    ) {

        if (
            suppressTextUpdate
        ) {

            return;
        }


        if (textUpdateTimer) {

            clearTimeout(
                textUpdateTimer
            );

        }


        textUpdateTimer =
            setTimeout(
                function () {

                    sendSnippetUpdate(
                        text
                    );

                },
                250
            );

    }


    /* ========================================================
       SEND SNIPPET
       ======================================================== */

    function sendSnippetUpdate(
        text
    ) {

        if (!socket) {
            return;
        }


        if (!connected) {
            return;
        }


        if (!joined) {
            return;
        }


        socket.emit(
            "snippet:update",
            {

                room_id:
                    roomId,

                text:
                    text

            }
        );


        setTextStatus(
            "Synced"
        );

    }


    /* ========================================================
       REMOTE SNIPPET
       ======================================================== */

    function handleRemoteSnippet(
        data
    ) {

        if (!data) {
            return;
        }


        /*
         * Ignore malformed messages.
         */

        if (
            typeof data.text !==
            "string"
        ) {

            return;
        }


        /*
         * Ignore our own message if the server
         * ever sends it back.
         */

        if (
            data.sender &&
            socket &&
            data.sender ===
                socket.id
        ) {

            return;
        }


        setSnippetFromRemote(
            data.text
        );


        setTextStatus(
            "Updated by another user"
        );

    }


    /* ========================================================
       APPLY REMOTE SNIPPET
       ======================================================== */

    function setSnippetFromRemote(
        text
    ) {

        suppressTextUpdate = true;


        if (snippetTextarea) {

            snippetTextarea.value =
                text;

        }


        updateSnippetDisplay(
            text
        );


        setTimeout(
            function () {

                suppressTextUpdate =
                    false;

            },
            0
        );

    }


    /* ========================================================
       SNIPPET DISPLAY
       ======================================================== */

    function updateSnippetDisplay(
        text
    ) {

        if (!snippetDisplay) {
            return;
        }


        /*
         * textContent is intentional.
         *
         * We DO NOT use innerHTML here.
         *
         * This prevents someone from injecting
         * HTML or JavaScript into the preview.
         */

        if (!text) {

            snippetDisplay.innerHTML =
                '<span class="empty-snippet">' +
                "Nothing shared yet." +
                "</span>";

            return;
        }


        snippetDisplay.textContent =
            text;

    }


    /* ========================================================
       TEXT STATUS
       ======================================================== */

    function setTextStatus(
        status
    ) {

        if (!textSaveStatus) {
            return;
        }


        textSaveStatus.textContent =
            status;

    }


    /* ========================================================
       P2P STATUS
       ======================================================== */

    function updateP2PStatus() {

        if (!p2pStatus) {
            return;
        }


        const peerCount =
            peers.size;


        if (!connected) {

            p2pStatus.innerHTML =
                '<i class="fas fa-circle"></i> Offline';

            return;
        }


        if (peerCount === 0) {

            p2pStatus.innerHTML =
                '<i class="fas fa-circle"></i> Waiting';

            return;
        }


        p2pStatus.innerHTML =
            '<i class="fas fa-circle"></i> ' +
            peerCount +
            (
                peerCount === 1
                    ? " peer"
                    : " peers"
            );

    }


    /* ========================================================
       TOAST
       ======================================================== */

    function showToast(
        message
    ) {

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


        console.log(
            "[Room]",
            message
        );

    }


    /* ========================================================
       PAGE VISIBILITY
       ======================================================== */

    document.addEventListener(
        "visibilitychange",
        function () {

            /*
             * We intentionally DON'T disconnect when
             * the browser tab becomes hidden.
             *
             * File transfers and WebRTC connections
             * should continue when possible.
             */

            if (
                document.visibilityState ===
                "visible"
            ) {

                updateP2PStatus();

            }

        }
    );


    /* ========================================================
       PAGE EXIT
       ======================================================== */

    window.addEventListener(
        "beforeunload",
        function () {

            if (
                socket &&
                connected &&
                joined
            ) {

                socket.emit(
                    "room:leave",
                    {
                        room_id:
                            roomId
                    }
                );

            }

        }
    );


    /* ========================================================
       PUBLIC API
       ======================================================== */

    window.FileShareRoom = {

        /*
         * Socket is assigned above after initialization.
         */

        socket:
            null,

        socketId:
            null,

        roomId:
            roomId,

        userId:
            userId,

        getPeers:
            function () {

                return Array.from(
                    peers
                );

            },

        isConnected:
            function () {

                return connected;

            },

        isJoined:
            function () {

                return joined;

            },

        sendSnippet:
            function (text) {

                sendSnippetUpdate(
                    text
                );

            },

        showToast:
            showToast

    };


    /* ========================================================
       START
       ======================================================== */

    initializeSnippet();

    initializeSocket();


})();