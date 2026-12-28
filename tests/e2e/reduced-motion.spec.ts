import { expect, test } from './fixtures'

test.use({ reducedMotion: 'reduce' })

test('the sketch-to-photo section is a still comparison', async ({ page }) => {
  await page.goto('/uk')
  const section = page.locator('#process')
  await section.scrollIntoViewIfNeeded()

  await expect(section.locator('ol li p:last-child').filter({ visible: true })).toHaveCount(
    await section.locator('ol li').count(),
  )
  const photo = section.locator('[style*="clip-path"]')
  await expect(photo).toHaveCSS('clip-path', 'inset(0px 50% 0px 0px)')
  await page.mouse.wheel(0, 300)
  await expect(photo).toHaveCSS('clip-path', 'inset(0px 50% 0px 0px)')
  expect(await section.locator('> div').evaluate((el) => getComputedStyle(el).position)).toBe(
    'static',
  )
})

test('the calculator shows the new price at once', async ({ page }) => {
  await page.goto('/en')
  const calculator = page.locator('#pricing')
  const price = calculator.locator('p[aria-hidden="true"] .tabular-nums').first()
  const before = await price.textContent()

  await expect(async () => {
    const [soon, later] = await calculator.evaluate(async (root) => {
      const read = () => root.querySelector('p[aria-hidden="true"] .tabular-nums')!.textContent
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
      root.querySelector<HTMLInputElement>('input[type="radio"]:not(:checked)')!.click()
      await wait(100)
      const first = read()
      await wait(1500)
      return [first, read()]
    })
    expect(later).not.toBe(before)
    expect(soon).toBe(later)
  }).toPass({ timeout: 20_000 })
})
