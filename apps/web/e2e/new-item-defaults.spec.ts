import { UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { apiUrl, toastMessage } from './support/video.js';

const PATH = '/settings/new-item-defaults';

// Every spec shares one API, so the built-in values go back afterwards.
test.afterEach(async ({ request }) => {
  await request.put(`${apiUrl()}${PATH}`, { data: { language: 'English', episodesPerSeries: 5 } });
});

test('[SETTINGS-defaults] the owner sets what new channels and series start with', async ({
  page,
  request,
}) => {
  await page.goto('/settings');
  const section = page.getByRole('region', { name: UI.newItemDefaultsSection.name });
  const language = section.getByRole('combobox', { name: UI.defaultLanguageInput.name });
  const episodes = section.getByRole('textbox', { name: UI.episodesPerSeriesInput.name });
  await expect(language).toHaveValue('English');
  await expect(episodes).toHaveValue('5');

  await language.click();
  await language.fill('French');
  await page.getByRole('option', { name: 'French' }).click();
  await episodes.fill('8');
  await section.getByRole('button', { name: UI.saveDefaultsButton.name }).click();
  await expect(
    toastMessage(page, 'Language set to French, Episodes per series set to 8'),
  ).toBeVisible();

  await page.goto('/channels');
  await page
    .getByRole('button', { name: /New channel/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox', { name: 'Language' })).toHaveValue('French');
  const name = `Defaults ${Date.now().toString(36)}`;
  await dialog.getByRole('textbox', { name: UI.channelNameInput.name }).fill(name);
  await dialog.getByRole('button', { name: UI.createChannelButton.name }).click();
  await expect(page).toHaveURL(/\/channels\/[^/]+/);

  const channelId = new URL(page.url()).pathname.split('/')[2]!;
  await page.goto(`/channels/${channelId}/series`);
  await page
    .getByRole('button', { name: /New series/ })
    .first()
    .click();
  await expect(
    page.getByRole('dialog').getByRole('textbox', { name: 'Episode count' }),
  ).toHaveValue('8');

  const created = await request.post(`${apiUrl()}/channels/${channelId}/series`, {
    data: { title: 'From the API' },
  });
  expect((await created.json()) as { episodeCount: number }).toMatchObject({ episodeCount: 8 });
});
