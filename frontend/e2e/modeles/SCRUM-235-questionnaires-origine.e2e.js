// Parcours « Disposer des questionnaires d'origine et de la rubrique Quiz » (SCRUM-235) : les 8 questionnaires
// chargés par la migration du backend, rubrique Quiz vide (RG40, RG41, RG43, RG50, RG53)
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from '../outils'

const NOMS = ['Analyse du besoin et positionnement', 'Analyse du besoin de l\'entreprise', 'Satisfaction à chaud',
  'Satisfaction à froid (effets de la formation)', 'Avis de l\'entreprise cliente', 'Avis du formateur',
  'Avis du financeur', 'Formulaire de réclamation']

test('un nouvel organisme trouve les 8 questionnaires et une rubrique Quiz vide', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque')

  // CA1 : 8 cartes, sans étiquette ni bouton en haut de la liste
  await page.getByRole('navigation', { name: 'Rubriques de la Bibliothèque' }).getByRole('link', { name: 'Questionnaires' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/questionnaires$/)
  await expect(page.locator('article.mod-modele .mod-modele-nom')).toHaveText(NOMS)
  await expect(page.locator('.mod-statut-pastille')).toHaveCount(0)
  await expect(page.locator('.frm-barre-actions')).toHaveCount(0)

  // CA3 : vignette de la page (titre, premières questions), nom et « Dupliquer »
  const carte = page.getByRole('article', { name: 'Satisfaction à chaud' })
  await expect(carte.locator('.pf-page h1')).toHaveText('SATISFACTION À CHAUD')
  await expect(carte.locator('.pf-intitule').first()).toContainText('1.')
  await expect(carte.locator('.pf-page')).not.toContainText('{{')
  await expect(carte.getByRole('button', { name: 'Dupliquer' })).toBeVisible()

  // CA2 : rubrique Quiz vide : seulement les deux cartes
  await page.getByRole('button', { name: '← Retour' }).click()
  await page.getByRole('navigation', { name: 'Rubriques de la Bibliothèque' }).getByRole('link', { name: 'Quiz' }).click()
  await expect(page.locator('.frm-depart-carte')).toHaveText([/Créer un quiz\s*À partir de zéro/, /Importer mon quiz\s*Word ou Excel/])
  await expect(page.locator('article.mod-modele')).toHaveCount(0)
})

test('CA4 : l’API renvoie les 8 questionnaires et leurs 144 questions ; aucun quiz', async ({ page }) => {
  await creerCompteParApi(page.request)
  const { formulaires } = await (await page.request.get('/api/formulaires/?type=QUESTIONNAIRE')).json()
  expect(formulaires).toHaveLength(8)
  expect(formulaires.reduce((n, f) => n + f.contenu.sections.reduce((m, s) => m + s.questions.length, 0), 0)).toBe(144)
  expect((await (await page.request.get('/api/formulaires/?type=QUIZ')).json()).formulaires).toEqual([])
})
