# 🪺 LifeNest

**Your cozy corner for tracking life.**

LifeNest is a personal Telegram bot that helps you check in with yourself: log your mood, get gentle reminders and build small, healthy habits. Formerly *TrackYourLife*.

> 🌱 LifeNest is a work in progress and isn't open to the public yet.

## ✨ Features

**Ready**

- 🔑 **Simple sign-up**: no email, no password, just a username and a recovery code

**Coming next**

- 🔄 **Account recovery**: get your account back on a new Telegram
- 🌤️ **Mood tracking**: rate your mood from 1 to 5, say what made you feel that way, and add a note if you like
- ⏰ **Reminders**: choose when LifeNest checks in with you, in your own timezone

**Later**

- 🫙 **Gratitude jar**: save the good moments
- 💭 **Small reflections**: short daily prompts
- 🧠 **Beck's thought record**: a tool from cognitive behavioral therapy to look at difficult thoughts differently

## 💬 Commands

| Command | What it does |
| --- | --- |
| `/start` | Says hello and shows you where to begin |
| `/register` | Creates your account |
| `/connect` | Brings your account to a new Telegram *(coming next)* |
| `/newcode` | Gives you a new recovery code |
| `/disconnect` | Disconnects your account from this Telegram *(coming next)* |

## 🧱 Under the hood

- **TypeScript** on **Cloudflare Workers**, with a cron trigger for reminders
- **Cloudflare D1** (SQLite) for storage
- **grammY** for the Telegram Bot API
- **Vitest** for unit tests
- Separate development and production environments

The business rules are pure functions, kept apart from the Cloudflare code so they can be tested on their own. More details in [ARCHITECTURE.md](ARCHITECTURE.md).

## 📄 License

TBD
