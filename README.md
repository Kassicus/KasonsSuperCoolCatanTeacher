# KasonsSuperCoolCatanTeacher

A tool to make me better at playing Catan.

It is a practice table called **Sixfold**: an original hex-and-dice settlement game you play in the browser against bots, with a built-in coach that marks the best move on the board, explains it, and reviews the moves you make.

Sixfold is its own game with its own name, terms and artwork, not a copy of Catan. The mechanics are the same kind (roll for resources, build along roads, trade, race to 10 points), so what you practise here carries over to the tabletop. The glossary below maps each Sixfold term to the one you will hear at the table.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer. There is nothing to install: the game has no dependencies.

```bash
npm start
```

Then open http://localhost:4600. The game saves itself in the browser, so you can close the tab and pick up where you left off. The whole game runs in the page; no account or API key is involved.

If port 4600 is taken, start it on another one: `PORT=4601 npm start`.

## What you can do

- Play 2 to 6 players. Each seat is you, or an easy, medium or hard bot. Give yourself several seats to play more than one hand.
- Five and six players use a larger board and the extra build phase after each turn.
- **Show best move** marks the recommended play on the board and lists the reasons, with a "Play it for me" button in the coach's message.
- **Move review** comments on your builds and placements after you make them. Turn it off in Settings.
- **My plan** tells the coach what you are going for: the Great Road, towns, new villages or charters. Its best move, its move reviews and its comments on trade offers then work towards that plan, and a line under the picker shows what it is aiming for and which cards that still needs. A move that wins the game on the spot still comes first. "Coach decides" returns to whatever looks strongest each turn.
- **Nothing happens to you unseen.** When a bot's move changes your cards, blocks one of your tiles or takes an award from you, the game stops and shows what happened and your hand, until you press Continue. Settings can limit this to losses, or turn it off.
- **What happened.** A panel on the right lists every move since you last finished a turn, under a heading for each player's turn, with the lines that involve you in bold. The coach, the log and the odds share the box beneath it.
- **Step by step.** Set the bot speed to "Step by step" in Settings and the game stops after every bot turn and waits for you to press Next (or Enter).
- **Charters in your hand** are labelled with whether they can be played now ("Play", "next turn", "on your turn"), and the play dialog explains the one-charter-per-turn rule before you commit.
- **Counter-offers.** When a bot offers a swap you can accept, decline or answer with your own swap, even if you don't hold the cards it asked for. The coach comments on the offer and on your counter.
- The **Odds** tab shows how often each number comes up, everyone's income, and what is left in the bank. The **Log** tab lists every move.
- "Pips on every spot" shows how many of the 36 dice rolls pay each building spot.

## Glossary

| Sixfold | At the table |
| --- | --- |
| Timber, clay, wool, grain, stone | Lumber, brick, wool, grain, ore |
| Woodland, claybank, meadow, farmland, crag, waste | Forest, hills, pasture, fields, mountains, desert |
| Village | Settlement |
| Town | City |
| Raiders | Robber |
| Charter | Development card |
| Watch | Knight |
| Survey | Road building |
| Windfall | Year of plenty |
| Corner | Monopoly |
| Landmark | Victory point card |
| Great Road | Longest road |
| Strongest Watch | Largest army |
| Pips | The dots under a number: how many of the 36 dice combinations roll it |
| Spot | An intersection where a village can stand |

## Tests

```bash
npm test
```

The tests cover the rules engine, the bots (whole games played at every player count, with consistency checks after each move), the advisor, and the table's flow: a full game in which every change to the player's hand must have been shown to them first.

## Layout

| Path | What is in it |
| --- | --- |
| `index.html`, `styles.css` | The page and its styles. No build step. |
| `src/engine/` | Rules: board generation, game state, every legal action. |
| `src/ai/` | Position evaluation, the three bot levels, a headless simulator. |
| `src/coach/` | The built-in advisor: best moves, reasons and move reviews. |
| `src/ui/` | Setup screen, board drawing, table, dialogs, coach panel. |
| `server/` | The local server. It only serves the files, so the page can load its scripts. |
| `test/` | `node --test` suites. |
