# spectoplay — the plugin author's tool

Write, try and pack plugins for [Specto Play](https://spectoplay.com). What a plugin is and what it answers is in the guide: [spectoplay-plugins](https://github.com/spectoplay/spectoplay-plugins).

No dependencies. It needs [Node.js](https://nodejs.org) 22 or newer, and Google Chrome for the studio.

## Install

```
npm install -g https://github.com/spectoplay/spectoplay-cli/archive/refs/tags/v0.3.0.tar.gz
```

Check it: `spectoplay` prints the list of commands.

## From a folder to a phone

```
spectoplay new my-plugin          # a music starter that works at once: manifest.json and api.js
spectoplay new my-plugin --video  # a video starter
spectoplay studio my-plugin       # the plugin in Chrome, drawn as on the phone; save a file and it restarts
spectoplay dev my-plugin          # the capsule: the plugin from this computer on your phone
spectoplay check my-plugin        # the manifest and the code checked, without running them
spectoplay pack my-plugin         # the package to give out: my_plugin-0.1.0.mpspkg
```

**The studio** opens a Chrome window: call the plugin, see its answer as the app's cards, with DevTools on the plugin's page. Music and video both: home, tabs, filters and search fields work in place as in the app, a video plays on its own page with all its formats listed, and every answer is checked against the contract — what the app would leave out or show wrong is listed beside it. A plugin of both halves has a «Music | Video» switch.

**The capsule** puts the plugin straight on your phone, with no package. It prints a QR code: in the app, open «Settings → Capsule → Scan QR code». The phone and the computer must be on the same Wi-Fi, or the phone on a USB cable with USB debugging on. Every save reaches the phone in half a second, and the plugin's console is printed here.

**The package.** `pack` signs the plugin with your author key and encrypts its code with the plugin key, and then prints the plugin key (`MPK1.…`). Give out the package and the key together. A listener sends both to [@spectoplay_bot](https://t.me/spectoplay_bot), which makes an installation file for their phone, and the phone asks for the key once. Nobody without the key can read the code, the server included.

## Your keys

`pack` makes your **author key** the first time, in `~/.mpsp/author.json`. **Keep a copy.** A new version of a plugin is accepted only when it is signed with the same key, so if the key is lost you can only publish a new plugin. The plugin key is made from the author key and the plugin's id. It is the same for every version, and `spectoplay key my-plugin` prints it again.

## Terms

Plugins are written and given out by their authors, under the [developer terms](https://spectoplay.com/terms/#developers).
