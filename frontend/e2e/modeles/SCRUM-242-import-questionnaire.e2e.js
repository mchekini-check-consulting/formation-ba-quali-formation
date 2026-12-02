// Parcours « Importer son propre questionnaire ou quiz (Word ou Excel) » (SCRUM-242) avec les fichiers de test fournis :
// questionnaire Word dans un nouveau questionnaire puis enregistré (« Mon questionnaire »), Excel, PDF refusé,
// « Satisfaction à chaud » remplacé puis quitté sans enregistrer, quiz Word depuis la fenêtre « Importer un quiz »
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from '../outils'

const FICHIERS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fichiers')
const fichier = (nom) => path.join(FICHIERS, nom)
const IMPORTER = 'Importer mon questionnaire (Word ou Excel)'

test('questionnaire Word et Excel, PDF refusé, « Satisfaction à chaud » quitté sans enregistrer', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/questionnaires/nouveau')
  await expect(page.getByRole('textbox', { name: 'Titre', exact: true })).toHaveValue('Nouveau questionnaire')

  // CA5 : un PDF est refusé
  await page.getByLabel(IMPORTER).setInputFiles(fichier('Fichier-non-accepte-test.pdf'))
  await expect(page.getByRole('alert')).toHaveText('Format non accepté. Importez un fichier Word (.docx) ou Excel (.xlsx).')

  // CA1 / CA2 : 6 questions dans 2 parties, titre du fichier, types détectés
  await page.getByLabel(IMPORTER).setInputFiles(fichier('Questionnaire-accueil-test.docx'))
  await expect(page.getByRole('status')).toContainText('« Questionnaire-accueil-test.docx » importé : 6 questions.')
  await expect(page.getByRole('textbox', { name: 'Titre', exact: true })).toHaveValue('Questionnaire d\'accueil')
  await expect(page.getByRole('textbox', { name: /^Question \d+$/ })).toHaveCount(6)
  await expect(page.getByRole('textbox', { name: 'Titre de la partie 1' })).toHaveValue('Votre situation')
  await expect(page.getByRole('textbox', { name: 'Titre de la partie 2' })).toHaveValue('Vos attentes')
  const types = [] // le type est dans la barre de la question, affichée au survol
  for (let n = 1; n <= 6; n += 1) types.push(await page.locator(`select[aria-label="Type de réponse de la question ${n}"]`).inputValue())
  expect(types).toEqual(['texte_long', 'choix_unique', 'oui_non', 'echelle_1_5', 'choix_multiple', 'texte_long'])

  // Enregistré : « Mon questionnaire » sur sa carte
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/questionnaires$/)
  await expect(page.getByRole('article', { name: 'Questionnaire d\'accueil' })).toContainText('Mon questionnaire')

  // CA4 : Excel : nom et 4 questions, la dernière facultative
  await page.goto('/bibliotheque/questionnaires/nouveau')
  await page.getByLabel(IMPORTER).setInputFiles(fichier('Questionnaire-modele-Excel-test.xlsx'))
  await expect(page.getByRole('textbox', { name: 'Titre', exact: true })).toHaveValue('Satisfaction - modèle Excel')
  await expect(page.getByRole('textbox', { name: /^Question \d+$/ })).toHaveCount(4)
  await expect(page.locator('.pm-obligatoire input[role="switch"]').nth(3)).not.toBeChecked()

  // CA6 / CA7 : « Satisfaction à chaud » : questions remplacées, titre gardé ; quitté sans enregistrer : rien ne change
  await page.goto('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
  await expect(page.getByRole('textbox', { name: 'Titre', exact: true })).toHaveValue('Satisfaction à chaud')
  const avant = await page.getByRole('textbox', { name: /^Question \d+$/ }).count()
  await page.getByLabel(IMPORTER).setInputFiles(fichier('Questionnaire-accueil-test.docx'))
  await expect(page.getByRole('textbox', { name: /^Question \d+$/ })).toHaveCount(6)
  await expect(page.getByRole('textbox', { name: 'Titre', exact: true })).toHaveValue('Satisfaction à chaud')
  await page.getByRole('button', { name: '← Retour' }).click()
  await page.getByRole('dialog', { name: 'Quitter sans enregistrer ?' }).getByRole('button', { name: 'Quitter sans enregistrer' }).click()
  await expect(page.getByRole('article', { name: 'Satisfaction à chaud' })).not.toContainText('Mon questionnaire')
  await page.goto('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
  await expect(page.getByRole('textbox', { name: /^Question \d+$/ })).toHaveCount(avant)
})

test('quiz Word depuis « Importer mon quiz » : bonnes réponses ☒ et question 4 encadrée en orange', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/quiz')
  await page.getByRole('button', { name: /Importer mon quiz/ }).click()
  const fenetre = page.getByRole('dialog', { name: 'Importer un quiz' })
  await fenetre.getByLabel('Fichier du quiz').setInputFiles(fichier('Quiz-final-test.docx'))
  await fenetre.getByRole('button', { name: 'Importer' }).click()

  // CA3
  await expect(page).toHaveURL(/\/bibliotheque\/quiz\/nouveau$/)
  await expect(page.getByRole('textbox', { name: 'Titre', exact: true })).toHaveValue('Quiz final – Excel')
  await expect(page.getByRole('button', { name: 'Bonne réponse : Ctrl + C' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Bonne réponse : Vrai' })).toHaveAttribute('aria-pressed', 'true')
  const orange = page.locator('.pm-a-verifier')
  await expect(orange).toHaveCount(1)
  await expect(orange.getByRole('textbox', { name: 'Question 4', exact: true })).toHaveValue('Quelle fonction cherche une valeur dans un tableau ?')
  await expect(orange).toContainText('Question importée : vérifiez le type et les réponses.')
  await orange.getByRole('button', { name: 'Bonne réponse : RECHERCHEV' }).click()
  await expect(page.locator('.pm-a-verifier')).toHaveCount(0)

  // Enregistré : « Mon quiz » dans la liste
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/quiz$/)
  await expect(page.getByRole('article', { name: 'Quiz final – Excel' })).toContainText('Mon quiz')
})
