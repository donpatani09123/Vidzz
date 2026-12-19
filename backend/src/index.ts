import path from 'path';
import { setupLive } from './socket/live';
import http from 'http';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { config } from './config';
import { apiRouter } from './controllers';
import { setupSocketGateway } from './socket';

const app = express();

// Middlewares
app.use(cors());
const root = path.resolve(__dirname, '../..');
app.get('/', (_, res) => res.sendFile(path.join(root, 'index.html')));
app.get('/calls', (_, res) => res.sendFile(path.join(root, 'web/src/mobile-calls.html')));
app.get('/live.js', (_, res) => res.sendFile(path.join(root, 'web/src/live.js')));
app.use(express.json());

// API Routes
app.use('/api', apiRouter);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Create HTTP and WebSocket server
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Attach WebRTC & Matchmaking Socket Gateway
setupSocketGateway(io);
setupLive(io);

server.listen(config.port, process.env.HOST || '127.0.0.1', () => {
  console.log(`====================================================`);
  console.log(`🚀 Friends App Backend Service is running on port ${config.port}`);
  console.log(`📡 WebSocket Gateway ready for WebRTC signaling & matching`);
  console.log(`🌍 Health Check: http://localhost:${config.port}/health`);
  console.log(`====================================================`);
});

export { app, server, io };
