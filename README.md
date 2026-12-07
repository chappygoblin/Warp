# Warp  

This application is an attempt to solve the fragmentation of several streaming platforms by "warping" through "portals" in the application. This application is being built with Windows as the main target OS and has been untested using other operating systems.


## Installation

Find the current release of Warp in the "Releases" tab and download the "Warp_0.3.1_x64-setup.exe". This is a guided installer and the app will be available to use very soon after installation. 

You may also leverage the source code and install though the terminal. (Node, Rust, and Tauri required)

```bash
  cd ~/warp
  npm i
  cd ./app
  npm run app:build
```

This builds the installer locally and allows you to setup like normal. 
## Setup

### Twitch
Click "Connect Twitch" on the main portal or click the cog wheel at the top right. (This opens the "Settings" menu) Click the "Connect Twitch" button which will open a Twitch Authorization window. (Sign into your account and choose to auth or not)

Authorizing will open another window asking for a code to "Activate you Device" which is provided under your connected Twitch account in the settings menu. Copy and paste that code into the browser and click "Activate" and then "Authorize". You can close the browser window after. 

This second activation allows you to keep your "Subscriber" status in the application since Twitch seperates authorization for Chat and Viewership. 
## Features

- Light/dark mode toggle
- Themes
- 7TV Emotes (Twitch)
- Streamer metrics (Twitch)
- Separate Window mode
- Quick switch between streamers
- And much more!

