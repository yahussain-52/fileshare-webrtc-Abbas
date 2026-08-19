import os
import re
import time
import secrets
import string
from threading import Lock

from flask import (
    Flask,
    render_template,
    request,
    redirect,
    url_for,
    jsonify,
)

from flask_socketio import (
    SocketIO,
    emit,
    join_room,
    leave_room,
)


# ============================================================
# APPLICATION CONFIGURATION
# ============================================================

app = Flask(
    __name__,
    template_folder="templates",
    static_folder="static",
)

app.config["SECRET_KEY"] = os.environ.get(
    "SECRET_KEY",
    secrets.token_hex(32),
)


# ============================================================
# SOCKET.IO
# ============================================================

socketio = SocketIO(
    app,
    cors_allowed_origins="*",
    async_mode="threading",
)


# ============================================================
# APPLICATION SETTINGS
# ============================================================

ROOM_ID_LENGTH = 8

MAX_ROOM_NAME_LENGTH = 32

MAX_USERS_PER_ROOM = 6

ROOM_INACTIVE_TIMEOUT = 60


# ============================================================
# IN-MEMORY ROOM STATE
# ============================================================
#
# IMPORTANT:
#
# There is NO persistent file storage.
#
# There is NO database.
#
# There is NO uploaded-file directory.
#
# Room information exists only in Python RAM.
#
# Example:
#
# rooms = {
#     "my-room": {
#         "created_at": 1234567890,
#         "last_activity": 1234567890,
#         "snippet": "hello",
#         "users": {
#             "socket-id": {
#                 "user_id": "browser-id",
#                 "joined_at": 1234567890
#             }
#         }
#     }
# }
#
# If the server restarts, this information disappears.
#
# Actual file data is transferred using WebRTC and never
# reaches these room handlers.
#
# ============================================================

rooms = {}

rooms_lock = Lock()


# ============================================================
# ROOM NAME VALIDATION
# ============================================================

ROOM_NAME_PATTERN = re.compile(
    r"^[A-Za-z0-9_.-]+$"
)


def is_valid_room_name(name):
    """
    Validate a custom room name.
    """

    if not name:
        return False

    if len(name) > MAX_ROOM_NAME_LENGTH:
        return False

    return bool(
        ROOM_NAME_PATTERN.fullmatch(name)
    )


# ============================================================
# RANDOM ROOM ID
# ============================================================

def generate_room_id(
    length=ROOM_ID_LENGTH
):
    """
    Generate a random room ID.
    """

    characters = (
        string.ascii_letters +
        string.digits
    )

    while True:

        room_id = "".join(
            secrets.choice(characters)
            for _ in range(length)
        )

        with rooms_lock:

            if room_id not in rooms:
                return room_id


# ============================================================
# CREATE ROOM
# ============================================================

def create_room(
    custom_name=None
):
    """
    Create an in-memory room.
    """

    if custom_name:

        if is_valid_room_name(
            custom_name
        ):

            room_id = custom_name

        else:

            room_id = generate_room_id()

    else:

        room_id = generate_room_id()


    with rooms_lock:

        # If the requested custom room already exists,
        # generate another unique room ID.

        if room_id in rooms:
            room_id = generate_room_id()


        now = time.time()


        rooms[room_id] = {

            "created_at":
                now,

            "last_activity":
                now,

            "snippet":
                "",

            "users":
                {},

        }


    print(
        f"[ROOM] Created: {room_id}"
    )


    return room_id


# ============================================================
# GET ROOM
# ============================================================

def get_room(
    room_id
):

    with rooms_lock:

        return rooms.get(
            room_id
        )


# ============================================================
# UPDATE ROOM ACTIVITY
# ============================================================

def update_room_activity(
    room_id
):

    with rooms_lock:

        room = rooms.get(
            room_id
        )

        if room:

            room["last_activity"] = (
                time.time()
            )


# ============================================================
# SOCKET MEMBERSHIP CHECK
# ============================================================

def is_socket_in_room(
    socket_id,
    room_id
):

    with rooms_lock:

        room = rooms.get(
            room_id
        )

        if not room:
            return False

        return (
            socket_id
            in room["users"]
        )


# ============================================================
# REMOVE SOCKET FROM ROOM
# ============================================================

def remove_socket_from_room(
    socket_id
):

    removed_room_id = None

    active_users = 0


    with rooms_lock:

        for (
            room_id,
            room
        ) in list(
            rooms.items()
        ):

            if socket_id in room["users"]:

                del room["users"][
                    socket_id
                ]


                room["last_activity"] = (
                    time.time()
                )


                removed_room_id = (
                    room_id
                )


                active_users = len(
                    room["users"]
                )


                break


    return (
        removed_room_id,
        active_users
    )


# ============================================================
# ROOM CLEANUP
# ============================================================

def cleanup_rooms():

    while True:

        socketio.sleep(30)


        now = time.time()

        expired_rooms = []


        with rooms_lock:

            for (
                room_id,
                room
            ) in list(
                rooms.items()
            ):

                user_count = len(
                    room["users"]
                )


                inactive_time = (
                    now -
                    room["last_activity"]
                )


                if (
                    user_count == 0
                    and
                    inactive_time >
                    ROOM_INACTIVE_TIMEOUT
                ):

                    expired_rooms.append(
                        room_id
                    )


            for room_id in expired_rooms:

                del rooms[
                    room_id
                ]


        for room_id in expired_rooms:

            print(
                f"[ROOM] Expired: {room_id}"
            )


# ============================================================
# CLEANUP TASK CONTROL
# ============================================================

cleanup_started = False


def start_cleanup_task():

    global cleanup_started


    if not cleanup_started:

        cleanup_started = True


        socketio.start_background_task(
            cleanup_rooms
        )


# ============================================================
# HOME PAGE
# ============================================================

@app.route("/")
def index():

    return render_template(
        "index.html",
        share_id=None,
        snippet="",
    )


# ============================================================
# CREATE ROOM
# ============================================================

@app.route(
    "/create",
    methods=["POST"]
)
def create_new_room():

    custom_name = (
        request.form.get(
            "share_name",
            ""
        )
        .strip()
    )


    if custom_name:

        if not is_valid_room_name(
            custom_name
        ):

            return (
                "Invalid room name. "
                "Use only letters, numbers, "
                "underscore, hyphen or dot.",
                400,
            )


    room_id = create_room(
        custom_name
    )


    return redirect(
        url_for(
            "view_room",
            room_id=room_id
        )
    )


# ============================================================
# ROOM PAGE
# ============================================================

@app.route(
    "/room/<room_id>"
)
def view_room(
    room_id
):

    room = get_room(
        room_id
    )


    if not room:

        return render_template(
            "index.html",
            share_id=None,
            snippet="",
            room_not_found=True,
        ), 404


    return render_template(
        "index.html",
        share_id=room_id,
        snippet=room["snippet"],
    )


# ============================================================
# ROOM INFORMATION
# ============================================================

@app.route(
    "/api/room/<room_id>"
)
def room_information(
    room_id
):

    room = get_room(
        room_id
    )


    if not room:

        return jsonify({
            "error":
                "Room not found"
        }), 404


    return jsonify({

        "room_id":
            room_id,

        "users":
            len(
                room["users"]
            ),

        "snippet":
            room["snippet"],

    })


# ============================================================
# HEALTH CHECK
# ============================================================

@app.route(
    "/health"
)
def health():

    with rooms_lock:

        room_count = len(
            rooms
        )


        user_count = sum(
            len(
                room["users"]
            )
            for room
            in rooms.values()
        )


    return jsonify({

        "status":
            "ok",

        "rooms":
            room_count,

        "users":
            user_count,

        "persistent_storage":
            False,

        "database":
            False,

        "webrtc_signaling":
            True,

    })


# ============================================================
# SOCKET.IO CONNECT
# ============================================================

@socketio.on("connect")
def handle_connect():

    print(
        f"[SOCKET] Connected: "
        f"{request.sid}"
    )


    start_cleanup_task()


# ============================================================
# SOCKET.IO DISCONNECT
# ============================================================

@socketio.on("disconnect")
def handle_disconnect():

    socket_id = request.sid


    print(
        f"[SOCKET] Disconnected: "
        f"{socket_id}"
    )


    (
        room_id,
        active_users
    ) = remove_socket_from_room(
        socket_id
    )


    if not room_id:
        return


    # Notify remaining users that this peer
    # has left the room.

    emit(
        "room:user_left",
        {
            "socket_id":
                socket_id,

            "active_users":
                active_users,
        },
        to=room_id,
    )


    print(
        f"[ROOM] "
        f"{socket_id} "
        f"left "
        f"{room_id}"
    )


# ============================================================
# JOIN ROOM
# ============================================================

@socketio.on("room:join")
def handle_room_join(
    data
):

    if not isinstance(
        data,
        dict
    ):

        emit(
            "room:error",
            {
                "message":
                    "Invalid room request."
            }
        )

        return


    room_id = (
        data.get(
            "room_id"
        )
        or ""
    ).strip()


    user_id = (
        data.get(
            "user_id"
        )
        or ""
    ).strip()


    if not room_id:

        emit(
            "room:error",
            {
                "message":
                    "Room ID is required."
            }
        )

        return


    if not user_id:

        emit(
            "room:error",
            {
                "message":
                    "User ID is required."
            }
        )

        return


    socket_id = request.sid


    with rooms_lock:

        room = rooms.get(
            room_id
        )


        if not room:

            emit(
                "room:error",
                {
                    "message":
                        "Room does not exist."
                }
            )

            return


        # If the socket is already registered,
        # don't register it again.

        already_joined = (
            socket_id
            in room["users"]
        )


        if not already_joined:

            # Capture existing peers BEFORE
            # inserting the new user.

            existing_peers = [
                sid
                for sid
                in room["users"]
            ]


            # Room capacity.

            if (
                len(room["users"])
                >= MAX_USERS_PER_ROOM
            ):

                emit(
                    "room:error",
                    {
                        "message":
                            "Room is full."
                    }
                )

                return


            room["users"][
                socket_id
            ] = {

                "user_id":
                    user_id,

                "joined_at":
                    time.time(),

            }

        else:

            existing_peers = [
                sid
                for sid
                in room["users"]
                if sid != socket_id
            ]


        room["last_activity"] = (
            time.time()
        )


        active_users = len(
            room["users"]
        )


        current_snippet = (
            room["snippet"]
        )


    # Join the actual Socket.IO room.

    join_room(
        room_id
    )


    print(
        f"[ROOM] "
        f"{user_id} "
        f"({socket_id}) "
        f"joined "
        f"{room_id}"
    )


    # ========================================================
    # SEND STATE TO THE NEW USER
    # ========================================================

    emit(
        "room:joined",
        {

            "room_id":
                room_id,

            "socket_id":
                socket_id,

            "active_users":
                active_users,

            "snippet":
                current_snippet,

            "peers":
                existing_peers,

        }
    )


    # ========================================================
    # NOTIFY EXISTING USERS
    # ========================================================

    if not already_joined:

        emit(
            "room:user_joined",
            {

                "socket_id":
                    socket_id,

                "user_id":
                    user_id,

                "active_users":
                    active_users,

            },

            to=room_id,

            include_self=False,
        )


# ============================================================
# LEAVE ROOM
# ============================================================

@socketio.on("room:leave")
def handle_room_leave(
    data
):

    if not isinstance(
        data,
        dict
    ):

        return


    room_id = (
        data.get(
            "room_id"
        )
        or ""
    ).strip()


    if not room_id:
        return


    socket_id = request.sid


    removed = False

    active_users = 0


    with rooms_lock:

        room = rooms.get(
            room_id
        )


        if (
            room
            and
            socket_id
            in room["users"]
        ):

            del room[
                "users"
            ][
                socket_id
            ]


            room[
                "last_activity"
            ] = time.time()


            active_users = len(
                room["users"]
            )


            removed = True


    if not removed:
        return


    leave_room(
        room_id
    )


    emit(
        "room:user_left",
        {

            "socket_id":
                socket_id,

            "active_users":
                active_users,

        },

        to=room_id,
    )


    print(
        f"[ROOM] "
        f"{socket_id} "
        f"left "
        f"{room_id}"
    )


# ============================================================
# LIVE SNIPPET UPDATE
# ============================================================

@socketio.on(
    "snippet:update"
)
def handle_snippet_update(
    data
):

    if not isinstance(
        data,
        dict
    ):

        return


    room_id = (
        data.get(
            "room_id"
        )
        or ""
    ).strip()


    text = data.get(
        "text",
        ""
    )


    if not room_id:
        return


    if not isinstance(
        text,
        str
    ):

        return


    # Prevent unexpectedly huge snippets.

    if len(text) > 1_000_000:

        emit(
            "room:error",
            {
                "message":
                    "Text content is too large."
            }
        )

        return


    with rooms_lock:

        room = rooms.get(
            room_id
        )


        if not room:
            return


        # Only users currently in the room
        # can update the room state.

        if (
            request.sid
            not in room["users"]
        ):

            return


        room["snippet"] = text

        room["last_activity"] = (
            time.time()
        )


    # Broadcast to everyone except sender.

    emit(
        "snippet:update",
        {

            "text":
                text,

            "sender":
                request.sid,

        },

        to=room_id,

        include_self=False,
    )


# ============================================================
# WEBRTC OFFER
# ============================================================

@socketio.on(
    "webrtc:offer"
)
def handle_webrtc_offer(
    data
):

    if not isinstance(
        data,
        dict
    ):

        return


    room_id = data.get(
        "room_id"
    )

    target_sid = data.get(
        "target_sid"
    )

    offer = data.get(
        "offer"
    )


    if not (
        room_id
        and target_sid
        and offer
    ):

        return


    sender_sid = request.sid


    # Both peers must belong to this room.

    if not is_socket_in_room(
        sender_sid,
        room_id
    ):

        return


    if not is_socket_in_room(
        target_sid,
        room_id
    ):

        return


    emit(
        "webrtc:offer",
        {

            "sender_sid":
                sender_sid,

            "offer":
                offer,

        },

        to=target_sid,
    )


# ============================================================
# WEBRTC ANSWER
# ============================================================

@socketio.on(
    "webrtc:answer"
)
def handle_webrtc_answer(
    data
):

    if not isinstance(
        data,
        dict
    ):

        return


    room_id = data.get(
        "room_id"
    )

    target_sid = data.get(
        "target_sid"
    )

    answer = data.get(
        "answer"
    )


    if not (
        room_id
        and target_sid
        and answer
    ):

        return


    sender_sid = request.sid


    if not is_socket_in_room(
        sender_sid,
        room_id
    ):

        return


    if not is_socket_in_room(
        target_sid,
        room_id
    ):

        return


    emit(
        "webrtc:answer",
        {

            "sender_sid":
                sender_sid,

            "answer":
                answer,

        },

        to=target_sid,
    )


# ============================================================
# WEBRTC ICE CANDIDATE
# ============================================================

@socketio.on(
    "webrtc:ice"
)
def handle_webrtc_ice(
    data
):

    if not isinstance(
        data,
        dict
    ):

        return


    room_id = data.get(
        "room_id"
    )

    target_sid = data.get(
        "target_sid"
    )

    candidate = data.get(
        "candidate"
    )


    if not (
        room_id
        and target_sid
        and candidate
    ):

        return


    sender_sid = request.sid


    if not is_socket_in_room(
        sender_sid,
        room_id
    ):

        return


    if not is_socket_in_room(
        target_sid,
        room_id
    ):

        return


    emit(
        "webrtc:ice",
        {

            "sender_sid":
                sender_sid,

            "candidate":
                candidate,

        },

        to=target_sid,
    )


# ============================================================
# DEBUG: ROOM LIST
# ============================================================

@app.route(
    "/api/rooms"
)
def debug_rooms():

    with rooms_lock:

        result = {}


        for (
            room_id,
            room
        ) in rooms.items():

            result[
                room_id
            ] = {

                "users":
                    len(
                        room["users"]
                    ),

                "created_at":
                    room[
                        "created_at"
                    ],

                "last_activity":
                    room[
                        "last_activity"
                    ],

            }


    return jsonify(
        result
    )


# ============================================================
# APPLICATION START
# ============================================================

if __name__ == "__main__":

    port = int(
        os.environ.get(
            "PORT",
            5000
        )
    )


    print()
    print("=" * 65)
    print(
        "              FILESHARE SERVER"
    )
    print("=" * 65)
    print()
    print(
        f"Port              : {port}"
    )
    print(
        "Persistent Storage : DISABLED"
    )
    print(
        "Database           : DISABLED"
    )
    print(
        "WebSocket          : ENABLED"
    )
    print(
        "WebRTC Signaling   : ENABLED"
    )
    print(
        f"Max Users / Room   : {MAX_USERS_PER_ROOM}"
    )
    print(
        f"Room Timeout       : {ROOM_INACTIVE_TIMEOUT}s"
    )
    print()
    print(
        "Actual file data is NOT handled by Flask."
    )
    print(
        "Files are transferred through WebRTC."
    )
    print()
    print("=" * 65)
    print()


    socketio.run(
        app,
        host="0.0.0.0",
        port=port,
        debug=True,
    )