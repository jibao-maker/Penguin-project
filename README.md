# Penguin Racing Game

A small 3D penguin race built with [Three.js](https://threejs.org/) and bundled with [Vite](https://vitejs.dev/). You steer a penguin down an icy track against two computer-controlled penguins, dodge (or break) ice blocks, and head for the finish line.

## Running the project

You need [Node.js](https://nodejs.org/) (LTS version). From the folder that contains `package.json`:

```
npm install
npx vite
```

Open the address Vite prints (usually `http://localhost:5173`). Opening `index.html` directly will not work, because the code uses ES module imports.

## Controls

| Key | Action |
| --- | --- |
| `A` / Left arrow | Steer left |
| `D` / Right arrow | Steer right |
| `W` / Up arrow | Speed boost (+3 forward speed while held) |
| `E` | Use item |
| `Space` | Roll 360° and smash the ice block you are touching |
| `Enter` | Skip intro cutscene / play music



## Project structure

```
Penguin-project/
├── README.md
├── main.js                      (copy of the game code)
└── PenguinProject - github/
    ├── index.html               page that loads main.js as a module
    ├── main.js                  the game code
    ├── package.json             dependencies: three, vite
    └── postcss.config.js
```

Run the commands from the `PenguinProject - github` folder.


