import { Router } from '@grammyjs/router';
import { Bot, InlineKeyboard } from 'grammy';
import { handleRegistration, type RegistrationButton, type RegistrationInput, type RegistrationIO } from '../commands/register';
import { type BotContext, handleStart } from '../commands/start';
import { findUserStateByTgId } from '../db/users';
import { parseCommand } from '../lib/command';
import { resolveRouterKey } from '../lib/routerKey';
import { toUtcTimestamp } from '../lib/utcTimestamp';
import { MESSAGES } from './messages';

function toInlineKeyboard(rows: RegistrationButton[][]): InlineKeyboard {
	const keyboard = new InlineKeyboard();
	rows.forEach((row, index) => {
		if (index > 0) {
			keyboard.row();
		}
		for (const button of row) {
			if ('copyText' in button) {
				keyboard.copyText(button.text, button.copyText);
			} else {
				keyboard.text(button.text, button.callbackData);
			}
		}
	});
	return keyboard;
}

function toRegistrationInput(ctx: BotContext): RegistrationInput | null {
	const callback = ctx.callbackQuery;
	if (callback) {
		if (callback.data === undefined) {
			return null;
		}
		return { kind: 'callback', data: callback.data, messageId: callback.message?.message_id ?? null };
	}

	if (!ctx.message) {
		return null;
	}

	const command = ctx.message.text !== undefined ? parseCommand(ctx.message.text) : null;
	if (command?.name === 'register') {
		return { kind: 'register', arg: command.arg };
	}
	if (command?.name === 'newcode') {
		return { kind: 'newcode' };
	}
	return { kind: 'other' };
}

function createRegistrationIO(ctx: BotContext, chatId: number): RegistrationIO {
	return {
		async send(text, buttons) {
			const sent = await ctx.api.sendMessage(chatId, text, buttons ? { reply_markup: toInlineKeyboard(buttons) } : undefined);
			return sent.message_id;
		},
		async deleteMessage(messageId) {
			await ctx.api.deleteMessage(chatId, messageId);
		},
	};
}

export function createBot(token: string, getDb: () => D1Database): Bot<BotContext> {
	const bot = new Bot<BotContext>(token);

	bot.use(async (ctx, next) => {
		const tgId = ctx.from?.id;
		const user = tgId !== undefined ? await findUserStateByTgId(getDb(), tgId) : null;
		ctx.user = user;
		ctx.routeKey = resolveRouterKey(user);
		await next();
	});

	// /register flow, /connect lockout and registration ban: answered here, everything else goes on to the commands and the router.
	bot.use(async (ctx, next) => {
		const input = toRegistrationInput(ctx);
		if (!input || !ctx.from || !ctx.chat) {
			await next();
			return;
		}

		if (ctx.callbackQuery) {
			await ctx.answerCallbackQuery();
		}

		const consumed = await handleRegistration(
			{ db: getDb(), tgId: ctx.from.id, now: toUtcTimestamp(new Date()), io: createRegistrationIO(ctx, ctx.chat.id) },
			input,
		);
		if (!consumed) {
			await next();
		}
	});

	bot.command('start', handleStart);

	const router = new Router<BotContext>((ctx) => ctx.routeKey);

	router.route('unregistered', async (ctx) => {
		if (ctx.chat) {
			await ctx.reply(MESSAGES.freeTextUnregistered);
		}
	});

	router.route('idle', async (ctx) => {
		if (ctx.chat) {
			await ctx.reply(MESSAGES.freeTextIdle);
		}
	});

	bot.use(router);

	bot.catch(async (err) => {
		const error = err.error;
		const message = error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown error';
		console.error(`Bot error on update ${err.ctx.update.update_id}: ${message}`);

		try {
			if (err.ctx.chat) {
				await err.ctx.reply(MESSAGES.error);
			}
		} catch (replyErr) {
			const replyMsg = replyErr instanceof Error ? `${replyErr.name}: ${replyErr.message}` : 'Unknown error';
			console.error(`Failed to send error reply: ${replyMsg}`);
		}
	});

	return bot;
}
