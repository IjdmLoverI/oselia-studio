import type { Page } from '@playwright/test'

import { expect, test } from './fixtures'

/**
 * Layout check at every window size: no sideways scroll, nothing poking out of the window, no
 * small scroll box that squeezes the content, no single-line text cut off by its own box. Runs in
 * a tall and a short (700 px) window, in Ukrainian and English, on the main pages and in the
 * states with a menu, the chat, an error or very long text.
 */
const WIDTHS = [320, 390, 600, 768, 900, 962, 1024, 1100, 1366, 1920]
const HEIGHTS = [900, 700]

/** Returns human-readable problems found on the current page. */
async function findLayoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = []
    const vw = document.documentElement.clientWidth
    const vh = window.innerHeight
    const root = document.scrollingElement as HTMLElement
    if (root.scrollWidth > vw + 1) {
      problems.push(`page scrolls sideways (${root.scrollWidth} > ${vw})`)
    }
    const describe = (el: Element) => {
      const label = el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 24)
      return `${el.tagName.toLowerCase()}[${label.replace(/\s+/g, ' ')}]`
    }
    const clippedByParent = (start: Element | null) => {
      for (let p = start; p && p !== document.body; p = p.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return true
      }
      return false
    }
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      const rect = el.getBoundingClientRect()
      if (rect.width <= 2 || rect.height <= 2) continue
      if (style.clip !== 'auto' || style.clipPath !== 'none') continue // visually hidden
      if ((rect.right > vw + 1 || rect.left < -1) && !clippedByParent(el.parentElement)) {
        problems.push(
          `outside window: ${describe(el)} (${Math.round(rect.left)}..${Math.round(rect.right)} of ${vw})`,
        )
      }
      if (
        !/^(textarea|input)$/i.test(el.tagName) &&
        !el.closest('[role="dialog"]') &&
        /(auto|scroll)/.test(style.overflowY) &&
        el.scrollHeight > el.clientHeight + 2
      ) {
        const horizontalOnly = el.scrollWidth > el.clientWidth && el.clientHeight < 140
        const small =
          vw > 500
            ? rect.height < vh * 0.5 && rect.width < vw * 0.9
            : rect.height < vh * 0.4 && rect.width >= vw * 0.5
        if (!horizontalOnly && small && rect.top < vh) {
          problems.push(
            `small scroll box: ${describe(el)} (${Math.round(rect.width)}x${Math.round(rect.height)})`,
          )
        }
      }
      if (
        el.children.length === 0 &&
        (el.textContent ?? '').trim() &&
        style.overflow === 'hidden' &&
        style.textOverflow !== 'ellipsis' &&
        style.whiteSpace === 'nowrap' &&
        el.scrollWidth > el.clientWidth + 2
      ) {
        problems.push(`text cut off: ${describe(el)}`)
      }
    }
    return problems
  })
}

const LONG = 'Дуже-довге-імʼя-без-пробілів-'.repeat(6)

test.describe('layout at every window size', () => {
  test.use({ reducedMotion: 'reduce' })
  test.skip(({ isMobile }) => isMobile, 'sizes are set by the test itself')

  for (const locale of ['uk', 'en'] as const) {
    test(`pages in ${locale}`, async ({ page }) => {
      test.setTimeout(10 * 60_000)
      await page.goto(`/${locale}`)
      const projectHref = await page
        .locator(`a[href^="/${locale}/projects/"]`)
        .first()
        .getAttribute('href')
      expect(projectHref).toBeTruthy()
      const routes = [`/${locale}`, projectHref!, `/${locale}/credits`, `/${locale}/no-such-page`]
      const failures: string[] = []

      for (const height of HEIGHTS) {
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height })
          for (const route of routes) {
            await page.goto(route)
            await page.waitForTimeout(250)
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
            if (height === 900 && [390, 962].includes(width) && route === routes[0]) {
              await page.screenshot({ path: `test-results/shots/${locale}-${width}.png` })
            }
            for (const problem of await findLayoutProblems(page)) {
              failures.push(`${width}x${height} ${route}: ${problem}`)
            }
          }
        }
      }
      expect(failures).toEqual([])
    })

    test(`menu, chat and forms in ${locale}`, async ({ page }) => {
      test.setTimeout(10 * 60_000)
      const failures: string[] = []
      const check = async (label: string, width: number, height: number) => {
        await page.waitForTimeout(250)
        for (const problem of await findLayoutProblems(page)) {
          failures.push(`${width}x${height} ${label}: ${problem}`)
        }
      }
      const openMenu = locale === 'uk' ? 'Відкрити меню' : 'Open menu'
      const askAssistant = locale === 'uk' ? 'Асистент' : 'Assistant'

      for (const height of HEIGHTS) {
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height })
          await page.goto(`/${locale}`)

          const menuButton = page.getByRole('button', { name: openMenu })
          if (await menuButton.isVisible()) {
            await menuButton.click()
            await expect(page.getByRole('dialog')).toBeVisible()
            await check('menu open', width, height)
            await page.keyboard.press('Escape')
          }

          await page.getByRole('button', { name: askAssistant, exact: true }).click()
          const panel = page.getByRole('dialog').last()
          await expect(panel.getByRole('textbox')).toBeVisible()
          await panel.getByRole('textbox').fill(LONG)
          await check('chat open, long text', width, height)
          await page.keyboard.press('Escape')

          const form = page.locator('form:has(input[name="name"])')
          await form.scrollIntoViewIfNeeded()
          await form.locator('input[name="name"]').fill(LONG)
          await form.locator('button[type="submit"]').click()
          await check('contact form with errors and a long name', width, height)
        }
      }
      expect(failures).toEqual([])
    })
  }
})
