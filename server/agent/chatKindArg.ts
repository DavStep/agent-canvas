import { z } from 'zod';
import { CHAT_KINDS } from '../../shared/chatKind.ts';

export const chatKindArg = z.enum(CHAT_KINDS).optional().describe('Board presentation of a worker. Use infra for a bounded build, test, merge, push, release or install. Use task for substantive work.');
