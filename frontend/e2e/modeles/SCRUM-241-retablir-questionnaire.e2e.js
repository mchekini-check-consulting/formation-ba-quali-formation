// Parcours « Rétablir le modèle d'origine d'un questionnaire » (SCRUM-241) : « Satisfaction à chaud » personnalisé,
// « Annuler », rétabli depuis la carte (la copie de BA ne change pas), puis depuis « Voir le modèle d'origine » sur la
// page (RG45, RG62)
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon } from '../outils'

const LIEN = 'Rétablir le modèle d’origine'

async function personnaliser(page, texte) {
  await page.goto('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
  await page.getByRole('textbox', { name: 'Question 1', exact: true }).fill(texte)
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  // Une fois BA dotée de sa copie, le message la cite (RG59)
  await expect(page.getByText(/^Questionnaire enregistré\./)).toBeVisible()
}

test('rétablir « Satisfaction à chaud » depuis la carte puis depuis la page', async ({ page }) => {
  // Parcours long (une trentaine d'étapes) : avec deux parcours en même temps, il dépasse parfois les 30 s par défaut
  // et s'arrête au milieu ; test.slow() lui donne trois fois plus de temps
  test.slow()
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'BA')
  await page.goto('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
  const texteOrigine = await page.getByRole('textbox', { name: 'Question 1', exact: true }).inputValue()

  // Questionnaire personnalisé, puis dupliqué pour BA avec cette version
  await personnaliser(page, 'Version de l’organisme')
  await page.goto('/bibliotheque/questionnaires')
  const carte = page.getByRole('article', { name: 'Satisfaction à chaud' })
  await carte.getByRole('button', { name: 'Dupliquer' }).click()
  const dupliquer = page.getByRole('dialog', { name: 'Dupliquer « Satisfaction à chaud »' })
  await dupliquer.getByRole('combobox', { name: 'Formation' }).selectOption({ label: 'BA' })
  await dupliquer.getByRole('button', { name: 'Créer le modèle de la formation' }).click()
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Modèle de la formation « BA » créé.')).toBeVisible()

  // CA2 : « Annuler » ne change rien
  await page.goto('/bibliotheque/questionnaires')
  await expect(carte.getByText('Personnalisé')).toBeVisible()
  await carte.getByRole('button', { name: LIEN }).click()
  const confirmation = page.getByRole('dialog', { name: 'Rétablir le modèle d’origine ?' })
  await expect(confirmation).toContainText('Vos modifications du questionnaire « Satisfaction à chaud » seront remplacées par la version fournie par l’application. Les questionnaires déjà dupliqués pour une formation ne changent pas.')
  await confirmation.getByRole('button', { name: 'Annuler' }).click()
  await expect(confirmation).toHaveCount(0)
  await expect(carte.getByText('Personnalisé')).toBeVisible()

  // CA1 : confirmé : plus d'étiquette ni de lien, les questions d'origine reviennent
  await carte.getByRole('button', { name: LIEN }).click()
  await confirmation.getByRole('button', { name: LIEN }).click()
  await expect(page.getByText('Modèle d’origine rétabli.')).toBeVisible()
  await expect(carte.locator('.mod-statut-pastille')).toHaveCount(0)
  await expect(carte.getByRole('button', { name: LIEN })).toHaveCount(0)
  await page.reload()
  await expect(carte.locator('.mod-statut-pastille')).toHaveCount(0)
  await carte.getByRole('link', { name: 'Satisfaction à chaud', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Question 1', exact: true })).toHaveValue(texteOrigine)

  // CA3 : la copie de BA garde sa version
  await page.goto('/bibliotheque')
  await page.getByRole('link', { name: 'Ouvrir le dossier BA' }).click()
  await page.getByRole('article', { name: 'Satisfaction à chaud' }).getByRole('link', { name: 'Satisfaction à chaud', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Question 1', exact: true })).toHaveValue('Version de l’organisme')

  // CA5 : depuis « Voir le modèle d'origine » : on reste sur la page, « ← Retour » quitte sans confirmation
  await personnaliser(page, 'Deuxième version')
  const adresse = page.url()
  await page.getByRole('button', { name: 'Voir le modèle d’origine' }).click()
  await page.getByRole('dialog', { name: 'Modèle d’origine · Satisfaction à chaud' }).getByRole('button', { name: LIEN }).click()
  await confirmation.getByRole('button', { name: LIEN }).click()
  await expect(page.getByText('Modèle d’origine rétabli.')).toBeVisible()
  expect(page.url()).toBe(adresse)
  await expect(page.getByRole('textbox', { name: 'Question 1', exact: true })).toHaveValue(texteOrigine)
  await expect(page.getByText('Modifications non enregistrées')).toHaveCount(0)
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(page.getByRole('dialog', { name: 'Quitter sans enregistrer ?' })).toHaveCount(0)
  await expect(page).toHaveURL(/\/bibliotheque\/questionnaires$/)
})
