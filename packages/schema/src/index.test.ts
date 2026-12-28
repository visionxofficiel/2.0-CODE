import { describe, expect, test } from "bun:test"
import { ImageAttachmentsSchema, PromptInputSchema } from "./index"

describe("image attachment contract", () => {
  const image = {
    name: "photo.png",
    mimeType: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  }
  test("accepts valid image attachments on prompts", () => {
    expect(PromptInputSchema.safeParse({ prompt: "inspect", attachments: [image] }).success).toBe(true)
  })
  test("rejects invalid base64, too many images, and oversized data", () => {
    expect(ImageAttachmentsSchema.safeParse([{ ...image, data: "%%%" }]).success).toBe(false)
    expect(ImageAttachmentsSchema.safeParse(Array.from({ length: 5 }, () => image)).success).toBe(false)
    expect(ImageAttachmentsSchema.safeParse([{ ...image, data: Buffer.alloc(8 * 1024 * 1024 + 1).toString("base64") }]).success).toBe(false)
  })
})
