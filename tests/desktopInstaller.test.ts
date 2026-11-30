import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'module';

/**
 * Desktop Studio's Windows installer (applications/app-kit/desktop/installer/installer.nsh, on electron-builder's
 * assisted NSIS installer): the install folder, a data folder (by default inside it) and the shortcuts are the
 * user's choice.
 *
 * Read as text: makensis is not run here (the release builds it). What is pinned is what no build would catch
 * until a user lost data: the uninstaller part ships forever (every update runs the PREVIOUS version's
 * uninstaller, whose stock removal is `RMDir /r $INSTDIR`), so it must keep moving a data folder inside the
 * install folder out of the way, stop before deleting anything when it cannot, and only ever delete the data when
 * a user uninstalling by hand says so.
 */
const ROOT = join(__dirname, '..');
const DESKTOP = join(ROOT, 'applications', 'app-kit', 'desktop');
const NSH = readFileSync(join(DESKTOP, 'installer', 'installer.nsh'), 'utf8').replace(/\r\n/g, '\n');
const PKG = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf8'));
const dataLocation = createRequire(import.meta.url)('../applications/app-kit/desktop/dataLocation.js') as any;

/** The body of `!macro NAME` up to its `!macroend`. */
function macro(name: string): string {
  const at = NSH.search(new RegExp(`^!macro ${name}\\b`, 'm'));
  if (at < 0) throw new Error(`no macro ${name}`);
  return NSH.slice(at, NSH.indexOf('\n!macroend', at));
}
/** The lines that are not comments. */
const code = (text: string) => text.split('\n').filter(l => !/^\s*;/.test(l)).join('\n');

describe('desktop installer: the configuration', () => {
  it('is the assisted installer, with this include, the folder page and both shortcut kinds', () => {
    expect(PKG.build.nsis).toMatchObject({
      oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, include: 'installer/installer.nsh',
    });
    // Shortcuts stay electron-builder's (made, then the unticked one removed): never disabled at compile time,
    // which would also stop the uninstaller from removing them.
    expect(PKG.build.nsis.createDesktopShortcut).toBeUndefined();
    expect(PKG.build.nsis.createStartMenuShortcut).toBeUndefined();
    expect(PKG.build.files).toContain('dataLocation.js');
  });

  it('names the file the app reads', () => {
    expect(dataLocation.INI_NAME).toBe('cleo-studio.ini');
    expect(code(NSH).match(/cleo-studio\.ini/g)?.length).toBeGreaterThanOrEqual(3);
    expect(code(macro('customInstall'))).toContain('Folder=$cleoDataFolder');
    expect(code(macro('customRemoveFiles'))).toContain('ReadINIStr $cleoData "$INSTDIR\\cleo-studio.ini" "Data" "Folder"');
  });
});

describe('desktop installer: compiles twice, warnings fatal', () => {
  it('declares and defines nothing at the top level: every Var and Function is inside a macro', () => {
    let depth = 0;
    for (const line of code(NSH).split('\n')) {
      if (/^!macro\s/.test(line)) depth++;
      else if (/^!macroend/.test(line)) depth--;
      else if (depth === 0) expect(line, line).not.toMatch(/^\s*(Var|Function|Section|Page)\b/);
    }
    expect(depth).toBe(0);
  });

  it('declares the installer variables in the page macro, ahead of .onInit, and the uninstaller ones as globals', () => {
    const page = macro('customPageAfterChangeDir');
    for (const v of ['cleoDataFolder', 'cleoPrevDataUser', 'cleoPrevDataMachine', 'cleoPrevLocUser', 'cleoPrevLocMachine', 'cleoWantDesktop', 'cleoWantMenu'])
      expect(page, v).toMatch(new RegExp(`^\\s*Var ${v}\\b`, 'm'));
    const remove = macro('customRemoveFiles');
    for (const v of ['cleoData', 'cleoDataChild', 'cleoDeleteData']) expect(remove, v).toContain(`Var /GLOBAL ${v}`);
  });
});

describe('desktop installer: the page', () => {
  const page = code(macro('customPageAfterChangeDir'));

  it('is skipped on an update, and offers `Data` in the real install folder, or the folder already in use', () => {
    expect(page).toMatch(/\$\{If\} \$\{isUpdated\}\s+Abort/);
    expect(page).toContain('StrCpy $1 "$INSTDIR\\Data"');
    expect(page).toContain('StrCpy $1 $cleoPrevDataMachine');
    expect(page).toContain('StrCpy $1 $cleoPrevDataUser');
    // instFilesPre appends the app's folder after this page: done here first, and the v1.2.0.x folder replaced.
    expect(page).toContain('StrCpy $INSTDIR "$INSTDIR\\${APP_FILENAME}"');
    expect(page).toContain('"cleo-desktop"');
  });

  it('asks for both shortcuts, ticked by default, and lets the data folder be browsed for', () => {
    expect(page).toContain('Create a &desktop shortcut');
    expect(page).toContain('Create a &Start Menu shortcut');
    expect(page).toContain('nsDialogs::SelectFolderDialog');
  });

  it('refuses an install folder whose path is too long to update (an update moves every file aside; Windows stops at 260)', () => {
    expect(page).toMatch(/Function cleoOptionsLeave\s+StrLen \$0 \$INSTDIR\s+\$\{If\} \$0 > 100[\s\S]*?Abort/);
    // The deepest file must stay within what the limit leaves: the dev host's C/C++ sources are not shipped.
    const host = PKG.build.extraResources.find((r: any) => r.to === 'host/node_modules');
    expect(host.filter).toContain('!**/*.{h,hh,hpp,c,cc,cpp,inc}');
  });

  it('refuses a drive, a relative path, the install folder itself, a nested folder inside it, and a folder it cannot write', () => {
    expect(page).toMatch(/StrLen \$1 \$0\s+\$\{If\} \$1 <= 3/);
    expect(page).toContain('${If} $1 != ":\\"');
    expect(page).toContain('${If} $0 == $INSTDIR');
    expect(page).toContain('${StrContains} $3 "\\" $2');
    expect(page.match(/\.cleo-write-test" w/g)?.length).toBe(2);
  });
});

describe('desktop installer: what it writes', () => {
  const install = code(macro('customInstall'));
  const init = code(macro('customInit'));

  it('reads the replaced install\'s data folder in .onInit, before its uninstaller removes the file', () => {
    expect(init).toContain('!insertmacro cleoReadPrevious HKCU $cleoPrevLocUser $cleoPrevDataUser');
    expect(init).toContain('!insertmacro cleoReadPrevious HKLM $cleoPrevLocMachine $cleoPrevDataMachine');
  });

  it('keeps the old locations for an update of an install that never recorded a data folder', () => {
    // Default only when there was no install to replace.
    expect(install).toMatch(/\$\{If\} \$cleoDataFolder == ""\s+\$\{AndIf\} \$0 == ""\s+StrCpy \$cleoDataFolder "\$INSTDIR\\Data"/);
  });

  it('writes the file as UTF-16LE with a byte-order mark, and opens an all-users data folder to every user', () => {
    expect(install).toContain('FileWriteWord $0 0xFEFF');
    expect(install).toContain('FileWriteUTF16LE');
    expect(install).toMatch(/\$installMode == "all"\s+nsExec::ExecToLog '"\$SYSDIR\\icacls\.exe" "\$cleoDataFolder" \/grant \*S-1-5-32-545:\(OI\)\(CI\)M/);
  });

  it('removes only the shortcuts the page left unticked', () => {
    expect(install).toMatch(/\$cleoWantDesktop == "0"\s+WinShell::UninstShortcut "\$newDesktopLink"\s+Delete "\$newDesktopLink"/);
    expect(install).toMatch(/\$cleoWantMenu == "0"\s+WinShell::UninstShortcut "\$newStartMenuLink"\s+Delete "\$newStartMenuLink"/);
  });
});

describe('desktop installer: the uninstaller keeps the data (it ships forever)', () => {
  const remove = code(macro('customRemoveFiles'));
  const at = (s: string) => { const i = remove.indexOf(s); expect(i, s).toBeGreaterThanOrEqual(0); return i; };

  it('still removes the app as electron-builder does: atomically on an update, then the whole folder', () => {
    expect(remove).toMatch(/\$\{if\} \$\{isUpdated\}[\s\S]*Call un\.atomicRMDir[\s\S]*Call un\.restoreFiles/);
    expect(remove).toContain('RMDir /r $INSTDIR');
  });

  it('moves a data folder inside the install folder aside before removing anything, and back after', () => {
    const aside = at('Rename "$INSTDIR\\$cleoDataChild" "$INSTDIR.cleo-data"');
    expect(aside).toBeLessThan(at('Call un.atomicRMDir'));
    expect(aside).toBeLessThan(at('RMDir /r $INSTDIR'));
    expect(at('RMDir /r $INSTDIR')).toBeLessThan(remove.lastIndexOf('!insertmacro cleoPutDataBack'));
    expect(code(macro('cleoPutDataBack'))).toContain('Rename "$INSTDIR.cleo-data" "$INSTDIR\\$cleoDataChild"');
  });

  it('stops before deleting anything when the data folder cannot be moved, and puts it back before any other stop', () => {
    expect(remove).toMatch(/Rename "\$INSTDIR\\\$cleoDataChild" "\$INSTDIR\.cleo-data"\s+\$\{If\} \$\{Errors\}[\s\S]*?Abort "/);
    const stock = remove.slice(at('Call un.restoreFiles'));
    expect(stock.indexOf('!insertmacro cleoPutDataBack')).toBeLessThan(stock.indexOf("Abort `Can't rename"));
  });

  it('deletes the data only when a user uninstalling by hand says Yes (No by default), and only Studio\'s folders', () => {
    expect(remove).toMatch(/\$\{IfNot\} \$\{Silent\}\s+\$\{AndIfNot\} \$\{isUpdated\}\s+MessageBox MB_YESNO\|MB_ICONQUESTION\|MB_DEFBUTTON2/);
    expect(remove).toMatch(/IDNO cleoKeepData\s+StrCpy \$cleoDeleteData "1"/);
    expect(remove).toMatch(/\$cleoDeleteData == "1"\s+RMDir \/r "\$cleoData\\User Data"\s+RMDir \/r "\$cleoData\\Projects"\s+RMDir "\$cleoData"/);
    // Never the folder itself recursively: a folder the user keeps other things in survives.
    expect(remove).not.toMatch(/RMDir \/r "\$cleoData"/);
  });

  it('a data folder left aside by an update that stopped half-way is put back by the next install', () => {
    expect(code(macro('cleoReadPrevious'))).toContain('Rename "${LOCATION}.cleo-data" "${PREV}"');
  });
});
