# Buzzers
Have you ever wanted to run a gameshow for up to 41 other people, but never had the buzzers? 
Now you do.

This is mainly built for running live You Dont Know Jack games, and I do think you *could* do jeopardy, but there are *way* better options for that, again, this is built for multiple choice option quiz games with a slide deck showing the questions and options or just as john buzzer if its in 1 buzzer mode.

But wait! isnt this just kahoot? I hear you ask! yes and no (see "why?" in the FAQ), yes it does follow the same format on player's end, but this is SUPER customisable, scoring, disable certain players, maximum of 6 options, heck I have BINGO and wendithappn, however it also does require an external slide deck for showing questions, but includes a score sheet/general display for the side of your slideshow.

## FAQ

### You said this is made for YDKJ games, Is there a "F*** You" easter egg?
Yes. yes there is, handwritten response too, try it, I dare ya (Text question easter egg toggleable in settings)

### My players are being evil
Screw em' you as the host (or producer) have as many as you need.

### Support for jack attack rounds? 
I don't know how this could work with how I made this so yea, if you want to take a crack at it, open a PR, i'd love to see it. although if you set it to 6/8-choice mode, something like Full Stream would be possible.

### Whats on said slide deck?
Music, Questions, everything except a scoreboard, who buzzed etc.

### The player controller sucks!
Thanks captain obvious, I was mainly on the configurability of everything (seriously, go look at the options), now yes, this controller is reminicent of YDKJ2015's but hey, what else could I do?

### Can we have all in one instead of requiring a slideshow?
Yes, but its in beta so warning

### Alright, where is the snark in the messages
You need to enable it in the settings, please read [This file](/src/snark.json) before turning on snark (it is what things will change to)

### What's coming?
In no particular order:
 - Literal jack attack support (minimize the jank)
 - Better [Tutorial](https://github.com/Hedgehawk11/buzzers/wiki/Quick-start)
 - Bounce gamemode (think Jackbox survey scramble, for lists longer than quixort, this one is probably not happening tho)
 - BINGO/Wendit UI revamp
 - Connections Gamemode
 - Full screen scoreboard
 - Some love to the main buzzer system
 - Better UI
 - YDKJ The Ride RNG preset for pick-a-value
 - whatever people ask via creating issues
 - ~~whatever I think of the next time I shower~~ other cool stuff.

### How do you decide what to add?
Whatever I decide to add, gets added, if there is a second branch, usually the name will say what I am adding, and there is almost always a few random qol and bug fixes (and bugs) added in as well

### Tutorial?
[Crappy outdated tutorial](https://github.com/Hedgehawk11/buzzers/wiki/Quick-start)

#### Video tutorial?
Possibly.

### How much experience with JACK would you recommend to understand the lingo
play a few episodes of [The Re-Ride](https://thereri.de) (use the unlock all feature and play a few at random) and you should understand enough, you probably shouldn't go for it as the style of your presentation.\
You can also just... not, your choice (but you should)

### Speaking of themes... what would you recommend
I'm planning to re-create the 2011/2015 games for my ui theme here... when I get around to it... eventually... probably...

### Why is there a 40 second option on the disordat, arn't they traditionally 30 seconds
well yes, but also, the fibbage 3 EAY final round choose soundtrack is 40 seconds sooooo... (but there still is a 30 second option so be quiet)

### And the 60/90 second options?
In the hypothetical situation where you want to give that kind of time, I gave the option 

### Sample slideshow?
IDK possibly

### Audio?
No. (someone else must do this beast)

### What's in this thing?
(breathes in) 
- 1,2,4,6,8 response multiple choice questions with the ability to toggle specific answers on and off, plus custom labels and diamond / grid / list layouts
- Text response mode for gibberish/anagram questions (or lame fill in the blanks)
- Dis or Dats (7 items, custom Dis/Dat labels)
- Bingo (5-letter word, up to 12 rounds)
- Wen dit happ'n (Before / Never / After)
- Fibbage (truth + lie timers, voting, 1-5x multiplier, hide-scores-mid-game option)
- Quixort (order 4-9 items + up to 3 trash, block timer, reveal view)
- Roadkill (episode-creator only: two clues + a streaming connector per pair, 1-12 pairs, configurable points, optional finale)
- 4-way (Basically like it or leave it from Salty Trivia)
- Episode runner (pre-set question list with per-question scoring/timing overrides)
- Audience display
- Timer display for host companion devices (timer is shown on audience display too)
- Room-code spotlight (force-join modal on all audience screens)
- Producers (Co-Hosts via PIN, can do everything the host can remotely)
- SCREWS (timed victim-pick, per-player block list)
- F*** You easter egg
- Team mode (share buzzer across multiple devices)
- Alliance mode (lump scores together)
- You or players can create the teams (up to 10 teams, and you can add a player limit)
- 42 Player cap.
- Three separate scoring modes (Uniform, JACK, and Pick-a-value (roulette, additive or single-target, animated))
- Full game log with re-ruling, manual score adjust, and global reset
- Configurable flow (lock-after-buzz, re-buzz, max buzzes per option, close-on-points, 1-600s timers)
- Per-player host powers (disable buzzer, kick / re-admit, screw-block, rename)
- Organized labeled menu
- Mostly Handwritten snark
- Coopertition mode (up to 3 players per device, Jeopardy-style control, optional animated avatars)
- Per-round Analytics
- Post-Game Review (export / share via code)
- ADHD stream-of-consciousness made README and eventual tutorial on how to use.
- PWA support
- and probably more I forgot about

### Why are you using gameshow terms in this thing
Play JACK, then you will know

### Why?
Because jackbox doesn't have a large player count, easily moddable version of JACK that I could use, and kahoot & similar pissed me off with the free limits and lack of question type variety (and screws).

### How can I ask for stuff?
Just create an issue

### How do I write a question?
It's your choice, just know AI cannot do YDKJ questions... at all\
(See the YDKJ: The Re-Ride floor "The Worst")

## How make work?
Just run the thing as you would a node app, as thats what it is or just use the instance [Here](https://buzzers.hedgehawk11.com/)

USE NODE 20+

### Setup:
```
npm install
```

### Development server:
```
npm run dev
```

### Development server but actually using a network (for LAN multi device testing):
```
npm run dev-server
```

### Set up for running on YOUR server (if vercel no worky)
```
npm run build
```

### Preview the production build:
```
npm run preview
```

### Run the tests:
```
npm run test:harness
```

## AI disclamer:
I am currently trying to learn node.js, and this was a project I decided to make, as I saw a possibility of this being useful, then added more and more then thought "wait this is actually kinda neat".\
This is mostly vibe-coded in its current state (github copilot and opencode), this was to serve as an example for me later on. I probably will de-vibe it later, with a better UI, and stuff like that. No promises tho as I am super lazy.\
Still adding new features using AI at this time, and dont worry, I dont YOLO ai code instantly, I test it out, make sure it works, then fix it myself if I have to. Also, I work on this in phases, where a lot gets added then I leave it be for a month or two, If there is a feature you want to add in, fork, make, PR, I read my emails.

Real Cool AI Scale: 5 (However I will frown on you if you use AI-generated art if you run a deployment (see AVATARS.md in /public for what I mean))

Built on playroom kit and nodejs
