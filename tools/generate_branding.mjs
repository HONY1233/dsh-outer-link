#!/usr/bin/env node
/**
 * Regenerate the DSH launcher icon and splash card from the supplied artwork.
 *
 * The launcher mark deliberately drops the "deepseek" wordmark: it is
 * unreadable at 48dp. The splash card keeps the full artwork, wordmark
 * included, and is used by both the native launch window and Flutter.
 *
 * Usage:
 *   cd tools && npm install && npm run branding
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'design/branding/app-icon-source.png')
const res = join(root, 'android/app/src/main/res')
const flutterAssets = join(root, 'flutter_ui/assets/branding')

/** Android density buckets and the bitmap sizes each one needs. */
const DENSITIES = [
  { name: 'mdpi', icon: 48, foreground: 108, splash: 240 },
  { name: 'hdpi', icon: 72, foreground: 162, splash: 360 },
  { name: 'xhdpi', icon: 96, foreground: 216, splash: 480 },
  { name: 'xxhdpi', icon: 144, foreground: 324, splash: 720 },
  { name: 'xxxhdpi', icon: 192, foreground: 432, splash: 960 },
]

/** White whale crop, excluding the wordmark below it. */
const WHALE_CROP = { left: 280, top: 300, width: 990, height: 780 }
/** Rounded tile bounds in the 1536px source. */
const CARD_CROP = { left: 268, top: 268, width: 1000, height: 1000 }

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function gradientSvg(size) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#0A1E52"/>' +
      '<stop offset="0.48" stop-color="#2450D8"/>' +
      '<stop offset="1" stop-color="#6B45E2"/>' +
      '</linearGradient></defs>' +
      `<rect width="${size}" height="${size}" fill="url(#g)"/>` +
      '</svg>',
  )
}

function roundedMask(size, radius) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
      `<rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="white"/>` +
      '</svg>',
  )
}

function circleMask(size) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
      `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="white"/>` +
      '</svg>',
  )
}

/** Turn near-white pixels in the crop into a transparent-background white mark. */
async function extractWhale() {
  const { data, info } = await sharp(source)
    .extract(WHALE_CROP)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const { width, height } = info
  const rgba = Buffer.alloc(width * height * 4)
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4
      const r = data[at]
      const g = data[at + 1]
      const b = data[at + 2]
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const alpha = Math.round(clamp((luma - 186) / 42, 0, 1) * 255)
      if (alpha > 8) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
      rgba[at] = 255
      rgba[at + 1] = 255
      rgba[at + 2] = 255
      rgba[at + 3] = alpha
    }
  }

  if (maxX < minX || maxY < minY) {
    throw new Error('could not find the white whale in the source artwork')
  }

  const trimmedWidth = maxX - minX + 1
  const trimmedHeight = maxY - minY + 1
  const trimmed = Buffer.alloc(trimmedWidth * trimmedHeight * 4)
  for (let y = 0; y < trimmedHeight; y++) {
    const from = ((minY + y) * width + minX) * 4
    const to = y * trimmedWidth * 4
    rgba.copy(trimmed, to, from, from + trimmedWidth * 4)
  }

  return {
    data: trimmed,
    width: trimmedWidth,
    height: trimmedHeight,
  }
}

async function whaleAt(whale, size, ratio) {
  const targetWidth = Math.max(1, Math.round(size * ratio))
  const { data, info } = await sharp(whale.data, {
    raw: { width: whale.width, height: whale.height, channels: 4 },
  })
    .resize({ width: targetWidth, fit: 'inside', kernel: 'lanczos3' })
    .png()
    .toBuffer({ resolveWithObject: true })
  return {
    data,
    width: info.width,
    height: info.height,
    left: Math.round((size - info.width) / 2),
    top: Math.round((size - info.height) / 2 - size * 0.015),
  }
}

async function adaptiveForeground(whale, size) {
  const mark = await whaleAt(whale, size, 0.61)
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: mark.data, left: mark.left, top: mark.top }])
    .png()
    .toBuffer()
}

async function legacyIcon(whale, size, round) {
  const background = await sharp(gradientSvg(size)).png().toBuffer()
  const mark = await whaleAt(whale, size, 0.62)
  const mask = round ? circleMask(size) : roundedMask(size, Math.round(size * 0.22))
  return sharp(background)
    .composite([
      { input: mark.data, left: mark.left, top: mark.top },
      { input: mask, blend: 'dest-in' },
    ])
    .png()
    .toBuffer()
}

async function splashCard() {
  const crop = await sharp(source).extract(CARD_CROP).resize(1024, 1024).png().toBuffer()
  return sharp(crop)
    .composite([{ input: roundedMask(1024, 232), blend: 'dest-in' }])
    .png()
    .toBuffer()
}

async function main() {
  const whale = await extractWhale()
  const card = await splashCard()

  await mkdir(flutterAssets, { recursive: true })
  await writeFile(join(flutterAssets, 'splash_card.webp'), await sharp(card).webp({ quality: 92 }).toBuffer())

  for (const density of DENSITIES) {
    const drawable = join(res, `drawable-${density.name}`)
    const mipmap = join(res, `mipmap-${density.name}`)
    await mkdir(drawable, { recursive: true })
    await mkdir(mipmap, { recursive: true })

    await writeFile(join(drawable, 'ic_launcher_foreground.png'), await adaptiveForeground(whale, density.foreground))
    await writeFile(join(drawable, 'splash_card.png'), await sharp(card).resize(density.splash, density.splash).png().toBuffer())
    await writeFile(join(mipmap, 'ic_launcher.png'), await legacyIcon(whale, density.icon, false))
    await writeFile(join(mipmap, 'ic_launcher_round.png'), await legacyIcon(whale, density.icon, true))
  }

  await mkdir(join(res, 'drawable'), { recursive: true })
  await mkdir(join(res, 'mipmap-anydpi-v26'), { recursive: true })
  await writeFile(
    join(res, 'drawable/ic_launcher_background.xml'),
    '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">\n' +
      '    <gradient\n' +
      '        android:angle="315"\n' +
      '        android:startColor="#0A1E52"\n' +
      '        android:centerColor="#2450D8"\n' +
      '        android:endColor="#6B45E2"\n' +
      '        android:type="linear" />\n' +
      '</shape>\n',
  )
  const adaptive =
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
    '    <background android:drawable="@drawable/ic_launcher_background" />\n' +
    '    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n' +
    '</adaptive-icon>\n'
  await writeFile(join(res, 'mipmap-anydpi-v26/ic_launcher.xml'), adaptive)
  await writeFile(join(res, 'mipmap-anydpi-v26/ic_launcher_round.xml'), adaptive)

  console.log(`generated ${DENSITIES.length} icon densities and splash assets`)
  console.log(`source: ${source}`)
}

await main()
