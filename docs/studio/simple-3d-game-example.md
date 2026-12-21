# Simple 3D Game (the Flux Paddles example)

Flux Paddles: you against a paddle run by an AI brain, on a surface of liquid light. The ball and both paddles
stir the surface as they move, and it takes the colour of whoever hit the ball last. First to seven wins; every
point shakes the camera and throws sparks. Open it from the example gallery (**Simple 3D Game**) and press Play.

It is edited in desktop Studio, as the project folder `examples/flux`
([examples/README.md](../../examples/README.md)); its scripts are under `Assets/Flux/Scripts`.

## Playing

| Action | Keyboard | Gamepad | Touch screen |
|---|---|---|---|
| Serve (and replay after a win) | Space | A | tap |
| Move the paddle | W / S | d-pad | drag |

The prompt under the court says which, for what you play with. Each return speeds the ball up a little, and the
rally's count shows under the court; the first to seven points wins.

## How it is made

One scene, **Main**: the arena (the **Flux Arena** template) with two **Neon Paddle** templates, the ball, the
surface and the score.

- **Rally.ts**, on the ball: serves, moves and bounces it, scores the points and writes the HUD (the score, the
  rival's and the prompt). It gives the surface and the ball the colour of the side that hit last.
- **Bat.ts**, a controller on each paddle: the player's follows the Rise and Fall actions or a drag; the other is run
  by the **Paddle Defense** AI brain, which intercepts a ball coming its way and recovers to the middle otherwise.
- **Flow.ts**, on the surface: a small fluid simulation (144 × 80 cells) the paddles and the ball push, written into
  a texture the surface's material reads as its flow map.
- **CameraFX.ts**, on the camera: shakes it on a point and fires the **Score Sparks** effect where it was scored, and
  keeps the court in view at any aspect.
- **MobileLayout.ts**, on the HUD: keeps the score and the controls inside the screen on a phone held upright.

## Tests

`npm test` in `examples/flux` plays the scene for a few seconds headless and holds the folder to the checks every
example meets (`tools/exampleKit`).
