#!/usr/bin/env python3
"""Regenerate docs/media/cleo-engine.png, the banner at the top of docs/README.md (the repository's front page).

The Cleo logo in Studio's blue glass (applications/app-kit/src/assets/logo/Cleo-glass.png, made by
tools/brandIcons.mjs) above the CLEO ENGINE wordmark, set as Studio's splash sets it: Outfit SemiBold, letters 0.3 em
apart, in Studio's text colour, on Studio's background, with a soft glow behind the glass like the loaders' backlight.

A picture rather than markdown text because a README cannot choose its font, and on its own dark card so it reads
the same on GitHub's light and dark themes.

Run from the repo root:  python tools/buildReadmeBanner.py
Needs Pillow. Deterministic: same inputs, same output.
"""

import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

LOGO = os.path.join('applications', 'app-kit', 'src', 'assets', 'logo', 'Cleo-glass.png')
FONT = os.path.join('applications', 'app-kit', 'src', 'assets', 'fonts', 'outfit', 'Outfit-SemiBold.ttf')
TARGET = os.path.join('docs', 'media', 'cleo-engine.png')

# Twice the size it shows at on GitHub (a README column is about 830 px wide), so it stays sharp on a dense screen.
WIDTH, HEIGHT = 1600, 600
RADIUS = 28
BACKGROUND = (15, 17, 23, 255)   # --bg, #0f1117
TEXT = (229, 231, 235, 255)      # --text, #e5e7eb
GLOW = (143, 143, 255)           # --highlight, #8f8fff: the glass's indigo

# The splash's proportions (LoadingScreen.tsx): a 180 px logo over a 24 px wordmark, scaled up.
LOGO_WIDTH = 360
WORDMARK_SIZE = 50
TRACKING = 0.3                   # em, Tailwind's tracking-[0.3em]
GAP = 46                         # logo bottom to the wordmark's cap height


def trimmed(image: Image.Image) -> Image.Image:
    box = image.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox()
    return image.crop(box) if box else image


def main() -> None:
    logo = trimmed(Image.open(LOGO).convert('RGBA'))
    scale = LOGO_WIDTH / logo.width
    logo = logo.resize((LOGO_WIDTH, round(logo.height * scale)), Image.Resampling.LANCZOS)

    font = ImageFont.truetype(FONT, WORDMARK_SIZE)
    word = 'CLEO ENGINE'
    spacing = TRACKING * WORDMARK_SIZE
    advances = [font.getlength(ch) for ch in word]
    # The visible run: every letter's advance plus the spacing between letters, none after the last.
    run = sum(advances) + spacing * (len(word) - 1)
    cap = font.getbbox('E', anchor='ls')
    cap_height = -cap[1]

    block = logo.height + GAP + cap_height
    top = (HEIGHT - block) // 2
    logo_x = (WIDTH - logo.width) // 2
    baseline = top + logo.height + GAP + cap_height

    # The card: Studio's background, rounded, transparent outside its corners.
    banner = Image.new('RGBA', (WIDTH, HEIGHT), (0, 0, 0, 0))
    card = Image.new('L', (WIDTH, HEIGHT), 0)
    ImageDraw.Draw(card).rounded_rectangle((0, 0, WIDTH - 1, HEIGHT - 1), RADIUS, fill=255)
    banner.paste(Image.new('RGBA', (WIDTH, HEIGHT), BACKGROUND), (0, 0), card)

    # The glow: the logo's silhouette, a little larger, blurred and tinted, behind the glass.
    halo_scale = 1.12
    halo_w, halo_h = round(logo.width * halo_scale), round(logo.height * halo_scale)
    halo_alpha = logo.getchannel('A').resize((halo_w, halo_h), Image.Resampling.LANCZOS)
    halo = Image.new('L', (WIDTH, HEIGHT), 0)
    halo.paste(halo_alpha, ((WIDTH - halo_w) // 2, top + (logo.height - halo_h) // 2))
    halo = halo.filter(ImageFilter.GaussianBlur(48)).point(lambda a: round(a * 0.42))
    glow = Image.new('RGBA', (WIDTH, HEIGHT), GLOW + (0,))
    glow.putalpha(Image.composite(halo, Image.new('L', (WIDTH, HEIGHT), 0), card))
    banner.alpha_composite(glow)

    banner.alpha_composite(logo, (logo_x, top))

    draw = ImageDraw.Draw(banner)
    x = (WIDTH - run) / 2
    for ch, advance in zip(word, advances):
        draw.text((x, baseline), ch, font=font, fill=TEXT, anchor='ls')
        x += advance + spacing

    os.makedirs(os.path.dirname(TARGET), exist_ok=True)
    banner.save(TARGET, optimize=True)
    print(f'{TARGET}: {WIDTH}x{HEIGHT}, {os.path.getsize(TARGET) // 1024} KiB')


if __name__ == '__main__':
    main()
