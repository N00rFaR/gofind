"""Browser end-to-end test of the required workflows (student, staff, theme).

Usage:  pip install playwright && playwright install chromium
        python3 tests/e2e_browser.py http://localhost:3000 [screenshot_dir]
Run it against a fresh server with the development accounts seeded.
"""
import asyncio, sys, os
from playwright.async_api import async_playwright, expect

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:3000'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
PW = os.environ['DEV_ACCOUNT_PASSWORD']  # same value the server was started with
CHROME = os.environ.get('CHROME_PATH')
errors = []

def step(msg):
    print('  ✓', msg)

async def shot(page, name, full=True):
    if SHOTS:
        await page.screenshot(path=os.path.join(SHOTS, name + '.png'), full_page=full)

async def login(page, ident):
    await page.goto(BASE + '/')
    await page.fill('#identifier', ident)
    await page.fill('#password', PW)
    await page.click('form button[type=submit]')
    await page.wait_for_selector('.topnav')

async def logout(page):
    await page.click('.user-chip')
    await page.click('[data-action=logout]')
    await page.wait_for_selector('#identifier')

def watch(page, who):
    page.on('pageerror', lambda e: errors.append(f'{who}: {e}'))
    page.on('console', lambda m: errors.append(f'{who} console: {m.text}') if m.type == 'error' else None)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) if CHROME else await p.chromium.launch()
        sctx = await browser.new_context(viewport={'width': 1440, 'height': 900})
        tctx = await browser.new_context(viewport={'width': 1440, 'height': 900})
        s = await sctx.new_page(); t = await tctx.new_page()
        watch(s, 'student'); watch(t, 'staff')

        print('Student workflow')
        await s.goto(BASE + '/')
        await s.fill('#identifier', '110001'); await s.fill('#password', 'wrong')
        await s.click('form button[type=submit]')
        await expect(s.locator('.alert-error')).to_contain_text('incorrect')
        step('wrong password shows a clear error')
        await s.click('.toggle-pw')
        assert await s.get_attribute('#password', 'type') == 'text'
        step('password visibility toggle works')
        await login(s, 'test.student@aui.ma')
        await expect(s.locator('h1')).to_contain_text('Hello, Salma')
        step('1-2. logged in with AUI email, student dashboard shown')
        await shot(s, '01-student-home')

        # staff signs in at the same time, so we can watch the report arrive live
        await login(t, '900001')
        await expect(t.locator('h1')).to_contain_text('records desk')
        step('staff dashboard open in a second browser')

        await s.click('.nav-links a[href="#/lost"]')
        await s.click('form button[type=submit]')
        await expect(s.locator('.field.invalid')).to_have_count(4)
        step('empty form shows field errors')
        await s.fill('#itemName', 'Black Jansport backpack')
        await s.select_option('#category', 'backpack')
        await s.click('label[for=color-black]')
        await s.fill('#description', 'Black Jansport backpack with two notebooks and a pencil case inside.')
        await s.fill('#features', 'Blue AUI sticker on the front pocket, red keychain')
        await s.select_option('#area', 'library')
        await s.fill('#locationDetail', 'Second floor, near the printers')
        await s.select_option('#eventTime', index=2)
        await shot(s, '02-lost-form-filled')
        await s.click('form button[type=submit]')
        code_el = s.locator('[data-testid=report-code]')
        await expect(code_el).to_have_text(__import__('re').compile(r'^GF-L-\d+$'))
        code = await code_el.inner_text()
        step(f'3-4. lost report submitted, code {code}')
        await shot(s, '03-submitted')

        print('Staff workflow')
        row = t.locator(f'tr[data-code="{code}"]')
        await expect(row).to_be_visible(timeout=8000)
        await expect(row).to_have_class(__import__('re').compile('is-new'))
        await expect(t.locator('.toast')).to_contain_text(code)
        step('3. new report appeared on the staff desk by itself (no refresh), highlighted as NEW')
        await shot(t, '04-staff-desk-new-report')

        await s.click('a[href^="#/reports/"]')
        await expect(s.locator(f'#r-{code}')).to_be_visible()
        await expect(s.locator(f'#r-{code} .status')).to_have_text('Submitted')
        step('5-6. report visible in My Reports with status Submitted')

        await t.fill('#code-search', 'GF-L-99999')
        await t.click('.code-search button[type=submit]')
        await expect(t.locator('.code-search .result-msg')).to_contain_text('No report found')
        step('search for unknown code shows a clear message')
        await t.fill('#code-search', code.lower())
        await t.click('.code-search button[type=submit]')
        await expect(t.locator('.drawer')).to_be_visible()
        await expect(t.locator('.drawer')).to_contain_text('Second floor, near the printers')
        await expect(t.locator('.drawer')).to_contain_text('110001')
        step('4-5. found report by code and opened full details')
        await shot(t, '05-staff-report-details')
        await t.select_option('#upd-status', 'under_review')
        await t.fill('#upd-note', 'We are checking the backpacks handed in this week.')
        await t.fill('#upd-internal', 'Shelf B, check tomorrow')
        await t.click('.drawer form button[type=submit]')
        await expect(t.locator('.drawer .drawer-head .status')).to_have_text('Under Review')
        step('6. staff changed status to Under Review')

        card = s.locator(f'#r-{code}')
        await expect(card.locator('.status')).to_have_text('Under Review', timeout=8000)
        await expect(card.locator('.feedback')).to_contain_text('checking the backpacks')
        await expect(card).not_to_contain_text('Shelf B')
        await expect(s.locator('[data-bell-count]')).to_have_text('1')
        step('7 / 9. student saw the new status + staff message live, with a notification; internal note hidden')
        await shot(s, '06-my-reports-updated')

        await logout(s)
        await login(s, '110001')
        await s.click('.nav-links a[href="#/reports"]')
        await expect(s.locator(f'#r-{code} .status')).to_have_text('Under Review')
        step('7-8. logged out and back in (with AUI ID); report still there')

        await s.goto(BASE + '/#/staff')
        await expect(s.locator('.denied h1')).to_have_text('Access denied')
        await expect(s.locator('table.reports')).to_have_count(0)
        step('10. student opening the staff page directly gets "Access denied" (enforced by the server)')
        await shot(s, '07-student-denied')

        print('Assistant')
        await s.goto(BASE + '/#/assistant')
        await s.click('button:has-text("New conversation")')
        for i, msg in enumerate(['I lost something', 'it is an iphone 14 pro max Black i think i lost in the lab of building 11', 'It has a scratch on the screen', 'Yesterday']):
            await s.fill('#chat-input', msg); await s.press('#chat-input', 'Enter')
            await expect(s.locator('.msg.bot .bubble:not(:has(.typing))')).to_have_count(i + 2, timeout=10000)
        await expect(s.locator('.draft-card')).to_contain_text('Black iPhone 14 Pro Max')
        await expect(s.locator('.draft-card')).to_contain_text('Lab of building 11')
        step('assistant asked follow-ups and built a complete draft from the chat')
        await shot(s, '08-assistant-draft')
        await s.click('[data-action=submit-draft]')
        chat_code = (await s.locator('.logged-card .code').last.inner_text()).strip()
        assert chat_code.startswith('GF-L-')
        step(f'assistant logged the report from the chat after confirmation: {chat_code}')
        await expect(t.locator(f'tr[data-code="{chat_code}"]')).to_be_visible(timeout=8000)
        step('the chat-logged report appeared on the staff desk live')
        await t.keyboard.press('Escape')
        await expect(t.locator('.drawer')).to_have_count(0)
        await t.fill('#code-search', chat_code)
        await t.click('.code-search button[type=submit]')
        await t.wait_for_selector('.drawer form')
        await t.select_option('#upd-status', 'possible_match')
        await t.fill('#upd-note', 'We have a black iPhone at the desk. Bring your ID card.')
        await t.click('.drawer form button[type=submit]')
        await expect(t.locator('.drawer .drawer-head .status')).to_have_text('Possible Match Found')
        await t.keyboard.press('Escape')
        await expect(s.locator('.chat-log')).to_contain_text(f'Update on {chat_code}', timeout=8000)
        await expect(s.locator('.chat-log')).to_contain_text('Bring your ID card')
        step('staff update was posted into the chat live')
        await shot(s, '08b-assistant-update')

        print('Theme workflow')
        await s.goto(BASE + '/#/')
        await s.click('.nav-right [data-theme-toggle]')
        assert await s.get_attribute('html', 'data-theme') == 'dark'
        step('1. switched to dark mode')
        for route, name in [('#/', 'home'), ('#/lost', 'lost'), ('#/found', 'found'), ('#/assistant', 'assistant'), ('#/reports', 'reports')]:
            await s.goto(BASE + '/' + route); await s.wait_for_timeout(400)
            await shot(s, f'09-dark-{name}')
        step('2-3. visited every student page in dark mode')
        await logout(s)
        await s.evaluate("localStorage.removeItem('gofind.theme')")  # prove it comes from the account
        await login(s, '110001')
        assert await s.get_attribute('html', 'data-theme') == 'dark'
        step('4-5. after logout/login the dark theme is restored from the account')
        assert await t.get_attribute('html', 'data-theme') == 'light'
        step('the staff account keeps its own (light) theme')

        await t.keyboard.press('Escape')
        await expect(t.locator('.drawer')).to_have_count(0)
        await t.click('.nav-right [data-theme-toggle]')
        await t.goto(BASE + '/#/staff'); await t.wait_for_timeout(500)
        await shot(t, '10-dark-staff')
        await t.click('.nav-right [data-theme-toggle]')

        m = await browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True)
        mp = await m.new_page(); watch(mp, 'mobile')
        await login(mp, '110001')
        await expect(mp.locator('.tabbar')).to_be_visible()
        await shot(mp, '11-mobile-home')
        await mp.goto(BASE + '/#/reports'); await mp.wait_for_timeout(500)
        await shot(mp, '12-mobile-reports')
        step('mobile layout with bottom tab bar')

        await browser.close()
    bad = [e for e in errors if 'Failed to load resource' not in e]
    if bad:
        print('Console errors:'); [print('  ', e) for e in bad]; sys.exit(1)
    print('\nALL BROWSER WORKFLOWS PASSED')

asyncio.run(main())
