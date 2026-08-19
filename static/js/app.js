/* ============================================================
   FILESHARE - MAIN APPLICATION CLIENT
   ============================================================ */

(function () {

    "use strict";


    /* ========================================================
       DOM ELEMENTS
       ======================================================== */

    const fileInput =
        document.getElementById(
            "fileInput"
        );


    const dropZone =
        document.getElementById(
            "dropZone"
        );


    const selectFilesButton =
        document.getElementById(
            "selectFilesButton"
        );


    const copyLinkButton =
        document.getElementById(
            "copyLinkButton"
        );


    const shareLinkInput =
        document.getElementById(
            "shareLinkInput"
        );


    const roomIdElement =
        document.getElementById(
            "roomId"
        );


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

            config = JSON.parse(
                configElement.textContent
            );

        } catch (error) {

            console.error(
                "[App] Failed to parse configuration:",
                error
            );

        }

    }


    const roomId =
        config.roomId || null;


    /* ========================================================
       FILE SIZE LIMIT
       ======================================================== */

    const MAX_FILE_SIZE =
        1024 * 1024 * 1024;


    /* ========================================================
       INITIALIZATION
       ======================================================== */

    function initialize() {

        initializeFileSelection();

        initializeDragAndDrop();

        initializeCopyLink();

        initializeRoomLink();

        initializeKeyboardShortcuts();

        initializeOnlineStatus();


        console.log(
            "[App] FileShare UI initialized."
        );

    }


    /* ========================================================
       FILE SELECTION
       ======================================================== */

    function initializeFileSelection() {

        if (
            selectFilesButton &&
            fileInput
        ) {

            selectFilesButton.addEventListener(
                "click",
                function (event) {

                    event.preventDefault();

                    fileInput.click();

                }
            );

        }


        if (!fileInput) {

            return;

        }


        fileInput.addEventListener(
            "change",
            function (event) {

                const files =
                    Array.from(
                        event.target.files || []
                    );


                processSelectedFiles(
                    files
                );


                /*
                 * Reset input so selecting the
                 * same file again triggers change.
                 */

                fileInput.value = "";

            }
        );

    }


    /* ========================================================
       DRAG AND DROP
       ======================================================== */

    function initializeDragAndDrop() {

        if (!dropZone) {

            return;

        }


        [
            "dragenter",
            "dragover"
        ].forEach(
            function (eventName) {

                dropZone.addEventListener(
                    eventName,
                    function (event) {

                        event.preventDefault();

                        event.stopPropagation();


                        dropZone.classList.add(
                            "drag-active"
                        );

                    }
                );

            }
        );


        [
            "dragleave",
            "dragend",
            "drop"
        ].forEach(
            function (eventName) {

                dropZone.addEventListener(
                    eventName,
                    function (event) {

                        event.preventDefault();

                        event.stopPropagation();


                        dropZone.classList.remove(
                            "drag-active"
                        );

                    }
                );

            }
        );


        dropZone.addEventListener(
            "drop",
            function (event) {

                const files =
                    Array.from(
                        event.dataTransfer.files || []
                    );


                processSelectedFiles(
                    files
                );

            }
        );

    }


    /* ========================================================
       PROCESS SELECTED FILES
       ======================================================== */

    function processSelectedFiles(
        files
    ) {

        if (!Array.isArray(files)) {

            return;

        }


        if (files.length === 0) {

            return;

        }


        const validFiles = [];


        files.forEach(
            function (file) {

                if (!file) {

                    return;

                }


                /*
                 * File size validation.
                 */

                if (
                    file.size >
                    MAX_FILE_SIZE
                ) {

                    showToast(
                        file.name +
                        " is larger than the 1 GB limit."
                    );

                    return;

                }


                validFiles.push(
                    file
                );

            }
        );


        if (
            validFiles.length === 0
        ) {

            return;

        }


        /*
         * IMPORTANT:
         *
         * We do NOT:
         *
         * fetch()
         * POST
         * FormData
         * upload to Flask
         *
         * Instead we dispatch a browser event.
         *
         * webrtc.js listens for:
         *
         * fileshare:files-selected
         *
         */

        window.dispatchEvent(
            new CustomEvent(
                "fileshare:files-selected",
                {
                    detail: {

                        files:
                            validFiles

                    }
                }
            )
        );


        console.log(
            "[App] Files selected:",
            validFiles.map(
                function (file) {
                    return file.name;
                }
            )
        );

    }


    /* ========================================================
       COPY SHARE LINK
       ======================================================== */

    function initializeCopyLink() {

        if (!copyLinkButton) {

            return;

        }


        copyLinkButton.addEventListener(
            "click",
            async function (event) {

                event.preventDefault();


                let link = "";


                if (
                    shareLinkInput &&
                    shareLinkInput.value
                ) {

                    link =
                        shareLinkInput.value;

                } else {

                    link =
                        window.location.href;

                }


                try {

                    await copyToClipboard(
                        link
                    );


                    showToast(
                        "Share link copied!"
                    );


                    updateCopyButton(
                        "Copied!"
                    );


                } catch (error) {

                    console.error(
                        "[App] Clipboard error:",
                        error
                    );


                    fallbackCopy(
                        link
                    );

                }

            }
        );

    }


    /* ========================================================
       CLIPBOARD
       ======================================================== */

    async function copyToClipboard(
        text
    ) {

        if (
            navigator.clipboard &&
            window.isSecureContext
        ) {

            await navigator.clipboard.writeText(
                text
            );

            return;

        }


        fallbackCopy(
            text
        );

    }


    /* ========================================================
       FALLBACK COPY
       ======================================================== */

    function fallbackCopy(
        text
    ) {

        const temporaryInput =
            document.createElement(
                "textarea"
            );


        temporaryInput.value =
            text;


        temporaryInput.style.position =
            "fixed";


        temporaryInput.style.opacity =
            "0";


        document.body.appendChild(
            temporaryInput
        );


        temporaryInput.focus();

        temporaryInput.select();


        try {

            document.execCommand(
                "copy"
            );


            showToast(
                "Share link copied!"
            );


            updateCopyButton(
                "Copied!"
            );


        } catch (error) {

            console.error(
                "[App] Fallback copy failed:",
                error
            );


            showToast(
                "Unable to copy link."
            );

        }


        temporaryInput.remove();

    }


    /* ========================================================
       COPY BUTTON STATE
       ======================================================== */

    function updateCopyButton(
        text
    ) {

        if (!copyLinkButton) {

            return;

        }


        const originalHTML =
            copyLinkButton.innerHTML;


        copyLinkButton.innerHTML =
            '<i class="fas fa-check"></i> ' +
            text;


        setTimeout(
            function () {

                if (
                    copyLinkButton
                ) {

                    copyLinkButton.innerHTML =
                        originalHTML;

                }

            },
            1500
        );

    }


    /* ========================================================
       ROOM LINK
       ======================================================== */

    function initializeRoomLink() {

        /*
         * If there is an input displaying the
         * room link, make sure it contains
         * the current URL.
         */

        if (
            shareLinkInput
        ) {

            if (
                !shareLinkInput.value
            ) {

                shareLinkInput.value =
                    window.location.href;

            }


            shareLinkInput.addEventListener(
                "click",
                function () {

                    shareLinkInput.select();

                }
            );

        }


        /*
         * Optional room ID element.
         */

        if (
            roomIdElement &&
            roomId
        ) {

            roomIdElement.textContent =
                roomId;

        }

    }


    /* ========================================================
       KEYBOARD SHORTCUTS
       ======================================================== */

    function initializeKeyboardShortcuts() {

        document.addEventListener(
            "keydown",
            function (event) {

                /*
                 * Ctrl/Cmd + O
                 *
                 * Open file picker.
                 */

                if (
                    (
                        event.ctrlKey ||
                        event.metaKey
                    ) &&
                    event.key.toLowerCase() ===
                        "o"
                ) {

                    /*
                     * Don't hijack browser shortcuts
                     * when user is typing inside an input.
                     */

                    const target =
                        event.target;


                    const isTyping =
                        target &&
                        (
                            target.tagName ===
                                "INPUT" ||
                            target.tagName ===
                                "TEXTAREA" ||
                            target.isContentEditable
                        );


                    if (!isTyping) {

                        event.preventDefault();


                        if (
                            fileInput
                        ) {

                            fileInput.click();

                        }

                    }

                }

            }
        );

    }


    /* ========================================================
       ONLINE / OFFLINE STATUS
       ======================================================== */

    function initializeOnlineStatus() {

        window.addEventListener(
            "online",
            function () {

                showToast(
                    "Internet connection restored."
                );

            }
        );


        window.addEventListener(
            "offline",
            function () {

                showToast(
                    "Internet connection lost."
                );

            }
        );

    }


    /* ========================================================
       TOAST
       ======================================================== */

    function showToast(
        message
    ) {

        if (!message) {

            return;

        }


        /*
         * Reuse an existing toast if the HTML
         * provides one.
         */

        let toast =
            document.getElementById(
                "toast"
            );


        /*
         * Otherwise create one dynamically.
         */

        if (!toast) {

            toast =
                document.createElement(
                    "div"
                );


            toast.id =
                "toast";


            toast.className =
                "toast";


            document.body.appendChild(
                toast
            );

        }


        toast.textContent =
            message;


        toast.classList.add(
            "show"
        );


        clearTimeout(
            toast._hideTimer
        );


        toast._hideTimer =
            setTimeout(
                function () {

                    toast.classList.remove(
                        "show"
                    );

                },
                3000
            );

    }


    /* ========================================================
       PUBLIC API
       ======================================================== */

    window.FileShareApp = {

        showToast:
            showToast,


        selectFiles:
            function () {

                if (
                    fileInput
                ) {

                    fileInput.click();

                }

            },


        getRoomId:
            function () {

                return roomId;

            },


        getCurrentUrl:
            function () {

                return window.location.href;

            }

    };


    /* ========================================================
       START APPLICATION
       ======================================================== */

    if (
        document.readyState ===
        "loading"
    ) {

        document.addEventListener(
            "DOMContentLoaded",
            initialize
        );

    } else {

        initialize();

    }


})();