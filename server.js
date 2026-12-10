import http from 'http';
import dotenv from 'dotenv';
import { Server } from 'socket.io';
import app from './src/app.js';
import connectDB from './src/config/db.js';
import Issue from './src/models/issue.model.js';
import {
  startJiraWorker,
  stopJiraWorker,
  setJiraSocketServer,
} from './src/services/jiraSyncService.js';

dotenv.config();

const PORT = process.env.PORT || 2000;
const VALID_STATUSES = ['UNRESOLVED', 'IN_PROGRESS', 'RESOLVED'];

const start = async () => {
  await connectDB();

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: '*',
    },
  });

  // Make the Socket.IO instance available to REST controllers via req.app.get('socketio').
  // (This must be set before requests are handled, not registered as late middleware.)
  app.set('socketio', io);
  setJiraSocketServer(io);

  io.on('connection', (socket) => {
    console.log('A client connected:', socket.id);

    socket.join('developers-room'); // Join a room for developers

    socket.on('issue_status_changed', async ({ issueId, status } = {}) => {
      try {
        if (!VALID_STATUSES.includes(status)) return;

        const issue = await Issue.findByIdAndUpdate(issueId, { status }, { new: true });
        if (issue) {
          // Broadcast change to everyone in the room
          io.to('developers-room').emit('issue_status_changed', {
            issueId: issue._id,
            status: issue.status,
          });
        }
      } catch (err) {
        console.error('Socket status update error:', err);
      }
    });

    socket.on('disconnect', () => {
      console.log('A client disconnected:', socket.id);
    });
  });

  server.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
    startJiraWorker();
  });

  const shutdown = (signal) => {
    console.log(`${signal} received — shutting down gracefully.`);
    stopJiraWorker();
    io.close();
    server.close(() => process.exit(0));
    // Safety net if connections refuse to close.
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
};

start().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
