import { readFile } from 'node:fs/promises'

/*
 * Real product photos for the example listings that `pnpm db:seed` and the
 * demo walk-through create, so local screens look like a real shop. Each is
 * a 1200 pixel square JPEG from Unsplash, free to use under the Unsplash
 * License; example-photos/README.md says where each came from.
 */
export const EXAMPLE_PHOTOS = [
  'bamboo-straw',
  'bamboo-toothbrush',
  'cutting-board',
  'jute-bag',
  'lunch-box',
  'planter',
  'soap',
  'spatula-set',
  'steel-bottle',
] as const

export type ExamplePhoto = (typeof EXAMPLE_PHOTOS)[number]

/** One example photo's bytes, ready to upload as `image/jpeg`. */
export function readExamplePhoto(name: ExamplePhoto): Promise<Buffer> {
  return readFile(new URL(`./example-photos/${name}.jpg`, import.meta.url))
}
