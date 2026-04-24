const express = require("express");
const http    = require("http");
const { Server } = require("socket.io");
const cors    = require("cors");

const app = express();

app.use(cors({
  origin: "*",
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type"],
}));
app.options("*", cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"], credentials: false },
  transports: ["polling", "websocket"],
  allowEIO3: true,
  pingTimeout: 60000,
  pingInterval: 25000,
});

const rooms = {};

function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function freshBoard() {
  return Array(9).fill(null);
}

function checkWinner(board) {
  const lines = [
    [0,1,2],[3,4,5],[6,7,8],
    [0,3,6],[1,4,7],[2,5,8],
    [0,4,8],[2,4,6],
  ];
  for (const [a, b, c] of lines) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line: [a, b, c] };
    }
  }
  if (board.every(Boolean)) return { winner: "draw", line: [] };
  return null;
}

io.on("connection", (socket) => {
  console.log(`[+] Connected: ${socket.id}`);

  // CREATE ROOM — name passed directly here
  socket.on("create_room", ({ name }, cb) => {
    let code;
    do { code = generateCode(); } while (rooms[code]);

    const safeName = (typeof name === "string" ? name.trim().slice(0, 16) : "") || "Player 1";

    rooms[code] = {
      players: [socket.id],
      marks:   { [socket.id]: "X" },
      names:   { [socket.id]: safeName },
      board:   freshBoard(),
      xTurn:   true,
      scores:  { X: 0, O: 0 },
    };

    socket.join(code);
    socket.data.room = code;
    socket.data.name = safeName;
    console.log(`[Room] Created ${code} by "${safeName}"`);
    cb({ ok: true, code, mark: "X" });
  });

  // JOIN ROOM — name passed directly here
  socket.on("join_room", ({ code, name }, cb) => {
    const room = rooms[code];
    if (!room)                    return cb({ ok: false, error: "Room not found" });
    if (room.players.length >= 2) return cb({ ok: false, error: "Room is full" });

    const safeName = (typeof name === "string" ? name.trim().slice(0, 16) : "") || "Player 2";

    room.players.push(socket.id);
    room.marks[socket.id] = "O";
    room.names[socket.id] = safeName;

    socket.join(code);
    socket.data.room = code;
    socket.data.name = safeName;
    console.log(`[Room] "${safeName}" joined ${code} as O`);

    const hostId   = room.players[0];
    const hostName = room.names[hostId];

    // Tell host: guest joined + guest's name
    io.to(hostId).emit("room_update", {
      players:      2,
      board:        room.board,
      xTurn:        room.xTurn,
      scores:       room.scores,
      opponentName: safeName,
    });

    // Tell guest: joined + host's name
    socket.emit("room_update", {
      players:      2,
      board:        room.board,
      xTurn:        room.xTurn,
      scores:       room.scores,
      opponentName: hostName,
    });

    cb({ ok: true, code, mark: "O" });
  });

  // MAKE MOVE
  socket.on("make_move", ({ index }) => {
    const code = socket.data.room;
    if (!code) return;
    const room = rooms[code];
    if (!room) return;

    const myMark      = room.marks[socket.id];
    const currentMark = room.xTurn ? "X" : "O";

    if (myMark !== currentMark)     return;
    if (room.board[index] !== null) return;
    if (checkWinner(room.board))    return;

    room.board[index] = myMark;
    room.xTurn = !room.xTurn;

    const result = checkWinner(room.board);
    if (result && result.winner !== "draw") {
      room.scores[result.winner] = (room.scores[result.winner] || 0) + 1;
    }

    io.to(code).emit("game_state", {
      board:  room.board,
      xTurn:  room.xTurn,
      scores: room.scores,
      result: result || null,
    });
  });

  // RESET GAME
  socket.on("reset_game", () => {
    const code = socket.data.room;
    if (!code || !rooms[code]) return;
    const room = rooms[code];
    room.board = freshBoard();
    room.xTurn = true;
    io.to(code).emit("game_state", {
      board:  room.board,
      xTurn:  room.xTurn,
      scores: room.scores,
      result: null,
    });
  });

  // DISCONNECT
  socket.on("disconnect", () => {
    const code = socket.data.room;
    console.log(`[-] Disconnected: ${socket.id}`);
    if (!code || !rooms[code]) return;

    const room = rooms[code];
    room.players = room.players.filter((id) => id !== socket.id);
    delete room.marks[socket.id];
    delete room.names[socket.id];

    if (room.players.length === 0) {
      delete rooms[code];
      console.log(`[Room] Deleted ${code} (empty)`);
    } else {
      io.to(code).emit("opponent_left");
    }
  });
});

app.get("/", (req, res) => res.json({ status: "ok", rooms: Object.keys(rooms).length }));

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log(`\n🎮 TicTacToe server running on http://localhost:${PORT}\n`));