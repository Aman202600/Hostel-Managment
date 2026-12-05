import type { Express } from 'express';
import serverlessApp from './serverless.js';

export { createApp, type CreateAppOptions } from './createApp.js';

const app: Express = serverlessApp;
export default app;
