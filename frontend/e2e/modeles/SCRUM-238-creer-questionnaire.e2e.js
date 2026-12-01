// Parcours « Créer un questionnaire ou un quiz » (SCRUM-238) : depuis un questionnaire ouvert, page vide, titre
// refusé, enregistrement et retour à la liste ; création d'un quiz depuis la rubrique vide (RG41, RG47, RG53, RG54)
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from '../outils'

test('créer un questionnaire depuis « Satisfaction à chaud » : « Créé par vous » dans la liste', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/questionnaires')
  // CA3 : pas de bouton « Créer » dans la liste
  await expect(page.getByRole('button', { name: /Créer/ })).toHaveCount(0)
  await page.getByRole('article', { name: 'Satisfaction à chaud' }).getByRole('link', { name: 'Satisfaction à chaud', exact: true }).click()

  // CA6 : modifié puis « + Créer un questionnaire » : la fenêtre d'abord ; « Continuer » reste
  await page.getByRole('textbox', { name: 'Question 1', exact: true }).fill('Modifiée')
  await page.getByRole('button', { name: 'Créer un questionnaire' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Quitter sans enregistrer ?' })
  await expect(fenetre).toContainText('Un nouveau questionnaire vide va s’ouvrir.')
  await fenetre.getByRole('button', { name: 'Quitter sans enregistrer' }).click()

  // CA1 : page vide, titre sélectionné, une question, pas de bouton « Créer »
  await expect(page).toHaveURL(/\/bibliotheque\/questionnaires\/nouveau$/)
  const titre = page.getByRole('textbox', { name: 'Titre', exact: true })
  await expect(titre).toHaveValue('Nouveau questionnaire')
  await expect(titre).toBeFocused()
  await expect(page.locator('.frm-meta')).toHaveText(/Nouveau\s*1 question/)
  await expect(page.getByRole('button', { name: 'Créer un questionnaire' })).toHaveCount(0)

  // CA2 : enregistrer sans changer le titre
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Donnez un titre à votre questionnaire avant d\'enregistrer.')).toBeVisible()

  // CA5 : complet et enregistré : retour à la liste, message, « Créé par vous »
  await titre.fill('Questionnaire d’accueil')
  await page.getByRole('textbox', { name: 'Question 1', exact: true }).fill('Comment avez-vous connu la formation ?')
  await page.getByRole('textbox', { name: 'Réponse 1 de la question 1', exact: true }).fill('Internet')
  await page.getByRole('textbox', { name: 'Réponse 2 de la question 1', exact: true }).fill('Bouche-à-oreille')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Questionnaire « Questionnaire d’accueil » créé.')).toBeVisible()
  await expect(page).toHaveURL(/\/bibliotheque\/questionnaires$/)
  const carte = page.getByRole('article', { name: 'Questionnaire d’accueil' })
  await expect(carte.locator('.mod-statut-pastille')).toHaveText('Créé par vous')
  await expect(carte.getByRole('button', { name: 'Rétablir le modèle d’origine' })).toHaveCount(0)
  // « Satisfaction à chaud » n'a pas été modifié
  await expect(page.getByRole('article', { name: 'Satisfaction à chaud' }).locator('.mod-statut-pastille')).toHaveCount(0)
})

test('CA4 : créer un quiz depuis la rubrique vide ; quitter sans enregistrer ne crée rien', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/quiz')
  await page.locator('.frm-depart-carte').filter({ hasText: 'Créer un quiz' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/quiz\/nouveau$/)
  await expect(page.getByRole('textbox', { name: 'Titre', exact: true })).toHaveValue('Nouveau quiz')
  await page.getByRole('textbox', { name: 'Titre', exact: true }).fill('Quiz Excel')
  await page.getByRole('button', { name: '← Retour' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Quitter sans enregistrer ?' })
  await expect(fenetre).toContainText('Le quiz ne sera pas créé.')
  await fenetre.getByRole('button', { name: 'Quitter sans enregistrer' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/quiz$/)
  await expect(page.locator('.frm-depart-carte')).toHaveCount(2)
  expect((await (await page.request.get('/api/formulaires/?type=QUIZ')).json()).formulaires).toEqual([])
})
