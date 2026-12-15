# Sandbox

A locomotion sandbox: a mannequin that walks and jogs in eight directions facing the camera, sprints freely, sets off, stops and turns round with their own clips, leans into curves, turns in place when you look away, jumps, falls and lands soft or hard, climbs stairs, with its feet planted and locked by IK on ramps, stairs and bumps, and a footstep heard each time a foot strikes the ground. And a car to get into (E by the driver's door) and drive on the vehicle simulation. It crouches (C) with a shorter capsule. And Firing Line's pistol, AK-47 and SAPS-12 shotgun to carry, aim, fire and reload (hold Q for the weapon wheel or tap it for the last weapon, right mouse, left mouse, R), in third person moving on rifle and pistol motion capture (each weapon has its own walks, jogs, crouch, turns and jumps, its recoil on every shot and its reload), or in first person (V) with Firing Line's viewmodels: aiming down the sights, magazines and a reserve, recoil and spread, the shotgun's pellets; their shots raycasts that push what they hit. All of it is the animator, the Character, Controller and Vehicle nodes and a few input-only scripts. Car model: "Dirty car" by 3D Error 404 (CC-BY-4.0).

For now you play [Third Person Fine Motion](../../docs/prefabs/third-person-fine-motion.md)'s motion-matched mannequin
(**Sandbox TPFM Player**, a variant of its TPFM Player on the Sandbox's collision layers): it walks, runs, strafes and jumps on
motion capture, steers round posts, walls and people, shoves people out of its way at a run, and vaults low walls and
climbs onto ledges on Jump (the **Traversal Lane** east of the course has two walls to vault and a ledge to climb).
The Sandbox's own player, with the car and the guns, is still here: set the Player Spawn's template back to **Player**
to play it. Fine Motion's captured clips are for non-commercial use only and may not be shared changed: see its page
before publishing a game made from this project.

A Cleo project folder: open it in the Cleo desktop app (Project ▸ Open Folder…), and what you change is what
git sees. See [examples/README.md](../README.md) for how the examples are kept: their binary data
(`npm run examples:fetch`), their tests (`npm test` here), and publishing a change.
