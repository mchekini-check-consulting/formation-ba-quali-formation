// Parcours « Voir un questionnaire ou un quiz » (SCRUM-236) : page d'un questionnaire fourni, aperçu avec des données
// d'exemple et fenêtre « Voir le modèle d'origine » (RG45, RG50)
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from '../outils'

test('ouvrir « Satisfaction à chaud », l’aperçu, puis le modèle d’origine', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/questionnaires')

  // CA1 : un clic sur la carte ouvre la page, avec toutes ses questions
  await page.getByRole('article', { name: 'Satisfaction à chaud' }).getByRole('link', { name: 'Satisfaction à chaud', exact: true }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/questionnaires\/origine-SATISFACTION_CHAUD$/)
  await expect(page.getByRole('navigation', { name: "Fil d'Ariane" })).toHaveText('Bibliothèque › Questionnaires › Satisfaction à chaud')
  await expect(page.locator('.frm-meta')).toHaveText(/Modèle d’origine\s*25 questions/)
  const feuille = page.getByRole('article', { name: 'Satisfaction à chaud' })
  // SCRUM-237 : la page s'ouvre directement modifiable, ses textes dans des champs
  await expect(feuille.locator('.pm-question')).toHaveCount(25)
  await expect(feuille.getByRole('textbox', { name: 'Texte d’introduction' })).toHaveValue(/\{\{formation_intitule\}\}/)
  await expect(page.getByRole('button', { name: 'Créer un questionnaire' })).toBeVisible() // SCRUM-238

  // CA2 : aperçu : la variable est remplacée par l'exemple, rien n'est modifiable
  await page.getByRole('checkbox', { name: 'Aperçu avec des données d’exemple' }).check()
  const apercu = page.getByRole('article', { name: 'Satisfaction à chaud (aperçu)' })
  await expect(apercu.locator('.pf-intro')).toContainText('Management d')
  await expect(apercu).not.toContainText('{{')
  await expect(apercu.locator('input, textarea, select, [contenteditable="true"]')).toHaveCount(0)

  // CA4 : questionnaire encore d'origine : la fenêtre ne propose que « Fermer »
  await page.getByRole('button', { name: 'Voir le modèle d’origine' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Modèle d’origine · Satisfaction à chaud' })
  await expect(fenetre.locator('.pf-question')).toHaveCount(25)
  await expect(fenetre.getByRole('button')).toHaveText(['Fermer'])
  await fenetre.getByRole('button', { name: 'Fermer' }).click()
  await expect(fenetre).toBeHidden()

  // « ← Retour » : la liste des questionnaires
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/questionnaires$/)
})

test('un questionnaire d’un autre organisme ou inconnu n’est pas accessible (404)', async ({ page }) => {
  await creerCompteParApi(page.request)
  expect((await page.request.get('/api/formulaires/999999/')).status()).toBe(404)
  expect((await page.request.get('/api/formulaires/origine-INCONNU/')).status()).toBe(404)
})
