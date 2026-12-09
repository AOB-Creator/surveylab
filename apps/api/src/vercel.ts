/**
 * Vercel Function entry: the whole API runs as one function behind /api/* (see vercel.json and api/index.js).
 * The Nest app is built once per instance and reused across requests.
 */
import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { setupApp } from './setup';

type Listener = (req: IncomingMessage, res: ServerResponse) => void;
let ready: Promise<Listener> | undefined;

async function build(): Promise<Listener> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  setupApp(app);
  await app.init();
  return app.getHttpAdapter().getInstance() as Listener;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  ready ??= build().catch((err) => {
    ready = undefined; // let the next request try again (e.g. the database was briefly unreachable)
    throw err;
  });
  const listener = await ready;
  listener(req, res);
}
