# Debugging scripts

When a script goes wrong, the Console says which line, and the script editor marks it. In the desktop app
you can also stop an application at a line of your script, step through it, and look at its variables. Studio
stays live the whole time, because the application runs in a window and a process of its own.

## Script errors

A script error in the Console ends with a link such as **Hero.ts:42**. Click it to open the script at that
line. If you open scripts in VS Code (*Options ▸ Studio ▸ Scripts*), the link opens the file there, at the
line.

The script editor marks every line that failed in the last run with a red squiggle. Hover it to read the
error and how many times it happened. The marks clear when you next press Play.

Line numbers are your own. A script runs under its path, `cleo-script:///Player/Hero.ts`, and line 42 of
your file is line 42 at runtime. The browser's own developer tools (F12) use the same names, so in a
browser you can find your scripts there by name.

## Debugging in a browser

A web page cannot drive another page's debugger, so in a browser the application window's own developer tools are the
debugger:

1. Play the application in a window: *Play ▸ Play in window*.
2. In the application window, press **F12** (**Cmd + Option + I** on a Mac).
3. Open **Sources**, then **cleo-script://**. Your scripts are listed by their path, with your own line
   numbers: set breakpoints, step through them and read their variables there.

The Debugger panel shows these steps in the browser, the application window's loading screen repeats the F12 hint,
and a script whose breakpoints Cleo cannot use says so in its tab. Script errors still link to their line from
the Console. Cleo's own debugger (below) and [debugging in VS Code](#debugging-in-vs-code) are in the desktop
app.

## The debugger

Cleo's own debugger stops an application that plays **in a window** (*Play ▸ Play in window*) in the desktop app.

An application playing in Studio's viewport runs on Studio's own thread, so a breakpoint cannot stop it
without freezing Studio too. Breakpoints are kept, but they do nothing there. The Debugger panel and
the script's tab say so, with a **Play in window** button that switches the Play target.

### Breakpoints

Click in the margin left of a line number to set a breakpoint; click it again to remove it. Right-click
the margin for more:

- **Add conditional breakpoint…** — stops only when an expression is true, such as `hp <= 0`.
- **Add logpoint…** — logs a message and never stops. Put expressions in braces: `hit {other.name} for
  {damage}`. The line appears in the Console under *Logpoint*, with a link back to the line.
- **Disable** / **Enable**, **Edit condition…**, **Remove**.

| Mark | Means |
|---|---|
| Red dot | A breakpoint. A bar across it: it has a condition. |
| Yellow diamond | A logpoint. |
| Hollow | Disabled, breakpoints are off, or waiting for a Restart (see below). |
| Yellow arrow and line | Where the application is stopped. |

Breakpoints belong to the project and are kept on this computer only. They move with their line as you
edit, and follow a script you rename.

A function with a breakpoint in it runs several times slower while the application is being debugged, even when
the breakpoint is never reached (it no longer runs optimized). Remove the ones you are done with, or switch
breakpoints off. Debugging costs nothing measurable otherwise.

**Edits and the running application.** The application runs the scripts as they were saved when you pressed Play.
After you change a script, its tab says *Changed since the application started*. Its breakpoints stay where they
were in the running code, and new or moved ones wait until you save and press **Restart**.

### When the application stops

The application stops at a breakpoint, on **Pause**, or where a script throws (see **Stop on exceptions**).
Studio comes to the front and opens the script at the line, and the Debugger panel shows where it
stopped. The application window freezes on its last frame, mutes its sound, and says *Paused in the Cleo Studio*.

**Play** in the top bar continues the application (it reads *Stopped · Hero.ts:42* while the application is stopped).
**Stop** closes the application window as usual, and **Restart** rebuilds and reloads it.

Hover a name in the stopped script to see its value. Only plain names and member chains are evaluated
(`this.target.position`), never calls, so hovering cannot change the application.

## The Debugger panel

The Debugger panel sits in the bottom strip beside Logger while an application plays in a window or a script is open in a
tab; otherwise it is out of the way. It comes forward on its own when the application stops.

| Control | Key | Does |
|---|---|---|
| **Continue** | F8 | Run on from here. The application window comes forward again. |
| **Pause** | F8 | Stop at the next line of a script that runs. |
| **Step over** | F10 | Run this line, calls and all. |
| **Step into** | F11 | Go into the function this line calls, if it is one of your scripts. |
| **Step out** | Shift + F11 | Finish this function. |
| **Stop on exceptions** | | Stop where a script throws, instead of only logging the error. On by default. |
| **Breakpoints on** | | Off lets the application run past every breakpoint without removing them. |

The keys work while an application is being debugged. Stepping never enters engine code: past the end of a
handler, a step goes on to the next line of a script that runs.

**Stop on exceptions** also stops for an exception a script catches itself. An error in `onUpdate`
happens every frame: when stopped on one, **Don't stop here again** goes on and stops no more for that
line until the application ends.

**Call stack** — where the application is stopped, innermost first: the function, its script and line, and the
node the script runs on. Engine code between your frames folds into one row. Click a frame to see its
variables and its line.

**Variables** — the selected frame's local variables, the values its closures hold, and `this`, the
script's node. Expand an object to see its properties; your script's fields come first and the engine's
internal fields are folded. The **Evaluate** box below runs an expression in the selected frame.

**Breakpoints** — every breakpoint in the project: click one to open its line, tick it to switch it on or
off, or remove it. *not run yet* means the line has not run in this application; *after Restart*, that its
script changed since the application was built.

## Application tree

The Application tree shows the nodes of an application playing in a window, live, and lets you change them while it runs.
While an application plays in a window, the Scene panel has an **Application tree** button beside **Filter nodes**. Press it
and the panel lists the running scene's nodes instead of the scene you are editing; press it again to go
back. The tree follows the application: nodes it spawns and despawns, renames, a scene switch.

- The root and its children show at first; open a node with its chevron. **Filter nodes** shows each node
  whose name has the text, and its ancestors.
- A node that runs a script shows the script's class beside its name. A hidden or dormant node is dimmed.
- A scene of more than 5,000 nodes lists its first 5,000.
- Click a node to show it in the Properties panel, as the application has it now.

Changes made in the Application tree go to the running application only. The scene you are editing does not change, and
Restart starts the application again from the scene. The Application tree closes when the application ends.

### Running node

What the application has of the node now. Changing a row changes the node in the running application.

| Row | Does |
|---|---|
| **Name** | The node's name. Takes a new one when you press Enter or leave the box. |
| **Type** | Its node type. *Dormant* when it is in the scene but not spawned. |
| **Visible** | Shows or hides it, with its children. |
| **While paused** | Whether it runs while the application is paused (its process mode). |
| **Groups** | The groups it is in. |

### Live transform

The node's local position, rotation (in degrees) and scale in the running application. Drag a label or type a value
to move it there. A body the physics moves goes on from where you put it.

### Script fields

The fields of the script the node runs, with their values now, updated a few times a second. Numbers,
on/off values, text and vectors can be changed; the script sees the new value from its next frame. A field
holding a node shows that node's name, and anything else (an array, an object, a material) shows what it
is, read-only.

## Debugging in VS Code

In the desktop app, VS Code's debugger can attach to an application playing in a window instead of Cleo's own.

1. *Options ▸ Studio ▸ Scripts ▸ Debugging*: **Debug scripts with** — *VS Code*. The app opens a debug
   port (**VS Code debug port**, 9339 unless you change it) that reaches only application windows, and only from
   this computer.
2. Open the [project folder](project-folders.md) in VS Code (**Project ▸ Open in Code Editor**). Its
   `.vscode/launch.json` has two configurations. If you replaced it with your own, **Copy launch configuration**
   (in Options or the Debugger panel) and add it back.
3. In VS Code, set breakpoints in your scripts and press **F5**:
   - **Debug Cleo game** runs `npm run debug`, which turns on VS Code debugging for this session and plays the
     application in a window (opening the project in Cleo first if it is not open), then attaches;
   - **Attach to the Cleo game** only attaches: press Play in Cleo yourself.

   The Debugger panel shows *VS Code is attached*.
4. The application plays in a window and stops at VS Code's breakpoints; step and inspect there. Cleo's top bar reads
   *Stopped in VS Code*, and its Play continues the application too.

Things to know:

- **One debugger at a time.** An application window takes one debugger, so with VS Code chosen Cleo's own debugger,
  its margin breakpoints and the Debugger panel's controls are off. Switch back with **Use Cleo's debugger**.
- **Script errors** stop VS Code only with **Caught Exceptions** ticked in its Breakpoints view. The engine
  catches every script's error so one script cannot stop the frame, so they are never "uncaught".
- **Columns are approximate** where types were stripped, so a step can highlight a little off within the
  line. Lines are exact.
- A script whose name holds a character a file name cannot (written `%`-escaped in the folder) does not bind
  breakpoints: rename it.
- Restart keeps VS Code attached; Stop or closing the application window ends its session.

## See also

[Scripting workflow](scripting-workflow.md) · [The Studio interface](interface.md#play-in-window) ·
[Scripting getting started](../scripting/getting-started.md)
