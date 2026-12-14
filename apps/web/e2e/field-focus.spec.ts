import { UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { openChannelDetail, openEditChannelModal } from './support/app.js';

test('[REQ-channel-034.S6] [UIC-E2] new field clears sticky footer at phone width', async ({
  page,
  channelsApi,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const channel = await channelsApi.create({
    name: 'Field focus',
    niche: 'finance',
    description: 'Field focus.',
  });
  await openChannelDetail(page, channel.id, 'Field focus');
  const modal = await openEditChannelModal(page);
  await modal
    .getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name })
    .click();
  const input = modal
    .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
    .last();
  await expect(input).toBeFocused();
  const save = modal.getByRole(UI.saveChannelChangesButton.role, {
    name: UI.saveChannelChangesButton.name,
  });
  const footerTop = await save.evaluate((element) => {
    let node: HTMLElement | null = element as HTMLElement;
    while (node && getComputedStyle(node).position !== 'sticky') node = node.parentElement;
    return node?.getBoundingClientRect().top ?? null;
  });
  expect(footerTop, 'sticky editor footer exists').not.toBeNull();
  const box = await input.boundingBox();
  expect(box, 'focused field is visible').not.toBeNull();
  expect(box!.y + box!.height, 'new field is fully above sticky footer').toBeLessThanOrEqual(
    footerTop!,
  );
});
