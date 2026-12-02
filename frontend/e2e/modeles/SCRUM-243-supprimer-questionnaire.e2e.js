// Parcours « Supprimer un questionnaire ou un quiz créé ou importé » (SCRUM-243, RG77) : pas de lien sur un
// questionnaire fourni, « Annuler », suppression d'un quiz « Créé par vous », refus pour un quiz dupliqué pour « BA »
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon } from '../outils'

const CONTENU = { introduction: '', sections: [{ titre: 'Partie 1', questions: [
  { texte: 'Expliquez à quoi sert un tableau croisé dynamique.', type: 'texte_long_corrige', options: [], obligatoire: true,
    points: 1, objectif: 1 }] }] }

async function creerQuiz(page, nom) {
  const reponse = await page.request.post('/api/formulaires/', { data: { type: 'QUIZ', nom, contenu: CONTENU } })
  expect(reponse.status(), await reponse.text()).toBe(201)
}

test('supprimer un quiz créé, « Annuler », refus pour un quiz dupliqué, pas de lien sur un questionnaire fourni', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'BA')
  await creerQuiz(page, 'Quiz de test à supprimer')
  await creerQuiz(page, 'Quiz final Excel')

  // CA3 : aucun lien « Supprimer » sur les questionnaires fournis
  await page.goto('/bibliotheque/questionnaires')
  await expect(page.getByRole('article', { name: 'Satisfaction à chaud' })).toBeVisible()
  await expect(page.locator('.mod-supprimer')).toHaveCount(0)

  // Le quiz « Quiz final Excel » est dupliqué pour BA
  await page.goto('/bibliotheque/quiz')
  const duplique = page.getByRole('article', { name: 'Quiz final Excel' })
  await duplique.getByRole('button', { name: 'Dupliquer' }).click()
  const dupliquer = page.getByRole('dialog', { name: 'Dupliquer « Quiz final Excel »' })
  await dupliquer.getByRole('combobox', { name: 'Formation' }).selectOption({ label: 'BA' })
  await dupliquer.getByRole('button', { name: 'Créer le modèle de la formation' }).click()
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Modèle de la formation « BA » créé.')).toBeVisible()

  // CA5 : refusé dès le clic, rien n'est supprimé
  await page.goto('/bibliotheque/quiz')
  await duplique.getByRole('button', { name: 'Supprimer' }).click()
  await expect(page.getByText('« Quiz final Excel » a été dupliqué pour 1 formation : il ne peut pas être supprimé.')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(duplique).toBeVisible()

  // CA2 : « Annuler » : rien n'est supprimé
  const carte = page.getByRole('article', { name: 'Quiz de test à supprimer' })
  await carte.getByRole('button', { name: 'Supprimer' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Supprimer « Quiz de test à supprimer » ?' })
  await expect(fenetre).toContainText('Le quiz sera supprimé de la Bibliothèque. Cette action est définitive.')
  await fenetre.getByRole('button', { name: 'Annuler' }).click()
  await expect(fenetre).toHaveCount(0)
  await expect(carte).toBeVisible()

  // CA1 : confirmé : le quiz disparaît, y compris après rechargement
  await carte.getByRole('button', { name: 'Supprimer' }).click()
  await fenetre.getByRole('button', { name: 'Supprimer' }).click()
  await expect(page.getByText('« Quiz de test à supprimer » supprimé.')).toBeVisible()
  await expect(carte).toHaveCount(0)
  await page.reload()
  await expect(duplique).toBeVisible()
  await expect(carte).toHaveCount(0)
})
