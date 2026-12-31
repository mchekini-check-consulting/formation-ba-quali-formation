// SCRUM-299 : Paramètres › Facturation. CA1 : tuile « à compléter » puis « Complet » ; CA2 : IBAN invalide refusé,
// rien n'est enregistré ; CA7 : la recherche « iban » fait apparaître la tuile Facturation.
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from './outils'

test('Paramètres : facturation à compléter, IBAN invalide refusé, enregistrement puis « ✓ Complet »', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/parametres')

  // CA7 et CA1 : la recherche « iban » ne laisse que la tuile Facturation, à compléter
  await page.getByRole('searchbox', { name: 'Rechercher un réglage' }).fill('iban')
  const tuile = page.getByRole('link', { name: /^Facturation/ })
  await expect(page.locator('.par-tuile')).toHaveCount(1)
  await expect(tuile).toContainText('● IBAN, BIC ou RCS à compléter')
  await tuile.click()
  await expect(page).toHaveURL(/\/parametres\/facturation$/)

  // CA2 : IBAN invalide : message sous le champ, rien n'est enregistré
  const rubrique = page.getByRole('region', { name: 'Facturation' })
  await rubrique.getByLabel('Forme juridique').selectOption('SAS')
  await rubrique.getByLabel(/^RCS/).fill('Lyon 123 456 789')
  await rubrique.getByLabel(/^IBAN/).fill('FR76 3000 6000 0112 3456 7890 188')
  await rubrique.getByLabel(/^BIC/).fill('BNPAFRPP')
  await rubrique.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(rubrique.getByText('IBAN invalide : vérifiez les chiffres.')).toBeVisible()

  // IBAN correct (avec espaces) et choix HT : enregistrés ; IBAN sans espaces après relecture
  await rubrique.getByLabel(/^IBAN/).fill('FR76 3000 6000 0112 3456 7890 189')
  await rubrique.getByText('En HT').click()
  await rubrique.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Paramètres de facturation enregistrés')).toBeVisible()
  await page.reload()
  const relue = page.getByRole('region', { name: 'Facturation' })
  await expect(relue.getByLabel(/^IBAN/)).toHaveValue('FR7630006000011234567890189')
  await expect(relue.getByRole('radio', { name: /En HT/ })).toBeChecked()

  // CA1 : la tuile passe à « ✓ Complet »
  await page.getByRole('navigation', { name: 'Fil d’Ariane' }).getByRole('link', { name: '← Paramètres' }).click()
  await expect(page.getByRole('link', { name: /^Facturation/ })).toContainText('✓ Complet')
})
