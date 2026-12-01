// Parcours « Paramétrer un quiz » (SCRUM-239) : créer un quiz, bonne réponse manquante, points, paramètres refusés
// puis acceptés, réouverture (RG51, RG55, RG56, RG57)
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from '../outils'

test('créer « Quiz Excel » : bonne réponse, points, seuil 80 %, paliers contrôlés', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/quiz/nouveau')
  await page.getByRole('textbox', { name: 'Titre', exact: true }).fill('Quiz Excel')
  await page.getByRole('textbox', { name: 'Question 1', exact: true }).fill('Quelle fonction calcule une moyenne ?')
  await page.getByRole('textbox', { name: 'Réponse 1 de la question 1', exact: true }).fill('SOMME')
  await page.getByRole('textbox', { name: 'Réponse 2 de la question 1', exact: true }).fill('MOYENNE')

  // CA2 : pas de bonne réponse : message et encadré rouge
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Indiquez la bonne réponse de la question 1.')).toBeVisible()
  await expect(page.locator('.pm-erreur')).toContainText('Bonne réponse à indiquer')

  // CA1 : le rond de « SOMME », puis celui de « MOYENNE » : seule « MOYENNE » reste bonne
  await page.getByRole('button', { name: 'Bonne réponse : SOMME' }).click()
  await page.getByRole('button', { name: 'Bonne réponse : MOYENNE' }).click()
  await expect(page.getByRole('button', { name: 'Bonne réponse : SOMME' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: 'Bonne réponse : MOYENNE' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.pm-option-bonne')).toContainText('Bonne réponse')

  // CA3 : 2 points : le total en haut est mis à jour
  await page.getByRole('textbox', { name: 'Question 1', exact: true }).hover()
  await page.getByRole('spinbutton', { name: 'Points de la question 1' }).fill('2')
  await expect(page.locator('.frm-meta')).toContainText('1 question · 2 points · réussite à 70 %')

  // CA5 : « En cours d'acquisition » 80 % et « Acquis » 70 % : refusé, rien n'est créé
  const parametres = page.getByRole('complementary', { name: 'Outils de modification du quiz' })
  await parametres.getByRole('spinbutton', { name: '« En cours d\'acquisition » à partir de (%)' }).fill('80')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Le palier « En cours d\'acquisition » doit être inférieur au palier « Acquis ».')).toBeVisible()
  expect((await (await page.request.get('/api/formulaires/?type=QUIZ')).json()).formulaires).toEqual([])

  // CA4 : seuil 80 %, enregistrer puis rouvrir : « réussite à 80 % »
  await parametres.getByRole('spinbutton', { name: '« En cours d\'acquisition » à partir de (%)' }).fill('50')
  await parametres.getByRole('spinbutton', { name: 'Seuil de réussite (%)' }).fill('80')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Quiz « Quiz Excel » créé.')).toBeVisible()
  await expect(page).toHaveURL(/\/bibliotheque\/quiz$/)
  await page.getByRole('article', { name: 'Quiz Excel' }).getByRole('link', { name: 'Quiz Excel', exact: true }).click()
  await expect(page.locator('.frm-meta')).toContainText('1 question · 2 points · réussite à 80 %')
  await expect(page.getByRole('button', { name: 'Bonne réponse : MOYENNE' })).toHaveAttribute('aria-pressed', 'true')
})
