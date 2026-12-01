// Parcours « Modifier un questionnaire ou un quiz sur la page » (SCRUM-237) : modifier « Satisfaction à chaud »,
// ajouter une question, enregistrement refusé puis accepté, quitter sans enregistrer (RG46 à RG52)
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from '../outils'

test('modifier « Satisfaction à chaud » sur la page, puis l’enregistrer : statut « Personnalisé »', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
  const question2 = page.getByRole('textbox', { name: 'Question 2', exact: true })

  // CA7 : questionnaire fourni : le titre ne se modifie pas
  await expect(page.getByRole('textbox', { name: 'Titre', exact: true })).toBeDisabled()

  // CA1 : clic sur la question 2, nouveau texte
  await question2.fill('Le délai entre votre inscription et la formation vous a-t-il convenu ?')
  await expect(page.getByText('Modifications non enregistrées')).toBeVisible()

  // CA2 : « Choix unique » : des réponses à compléter apparaissent
  await question2.hover()
  await page.getByRole('combobox', { name: 'Type de réponse de la question 2' }).selectOption({ label: 'Choix unique' })
  await expect(page.getByRole('textbox', { name: 'Réponse 1 de la question 2', exact: true })).toHaveValue('Réponse 1')

  // CA3 : curseur dans la question 2, « Oui / Non » : question vide en 3e position
  await question2.click()
  const panneau = page.getByRole('complementary', { name: 'Outils de modification du questionnaire' })
  await panneau.getByRole('button', { name: 'Oui / Non', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Question 3', exact: true })).toHaveValue('')

  // CA4 : enregistrer sans la remplir : message, encadré rouge, rien n'est enregistré
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('La question 3 n\'a pas de texte.')).toBeVisible()
  await expect(page.locator('.pm-erreur')).toHaveCount(1)
  await expect(page.locator('.pm-erreur')).toContainText('Texte de la question à saisir')

  // On la remplit, avec une variable insérée au curseur (RG52)
  const question3 = page.getByRole('textbox', { name: 'Question 3', exact: true })
  await question3.fill('Recommanderiez-vous cette formation, ')
  await question3.press('End')
  await panneau.getByRole('button', { name: 'Prénom', exact: true }).click()
  await expect(question3).toHaveValue('Recommanderiez-vous cette formation, {{apprenant_prenom}}')

  // CA6 : enregistrer : « Questionnaire enregistré. », statut « Personnalisé » sur la page et dans la liste
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Questionnaire enregistré.')).toBeVisible()
  await expect(page.locator('.frm-meta')).toHaveText(/Personnalisé\s*26 questions/)
  await expect(page.getByText('Modifications non enregistrées')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Question 3', exact: true })).toHaveValue('Recommanderiez-vous cette formation, {{apprenant_prenom}}')
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(page.getByRole('article', { name: 'Satisfaction à chaud' }).locator('.mod-statut-pastille')).toHaveText('Personnalisé')
})

test('CA5 : modifié puis « ← Retour » › « Quitter sans enregistrer » : rien n’est modifié', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/questionnaires/origine-AVIS_FORMATEUR')
  const question1 = page.getByRole('textbox', { name: 'Question 1', exact: true })
  const avant = await question1.inputValue()
  await question1.fill('Texte modifié')
  await page.getByRole('button', { name: '← Retour' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Quitter sans enregistrer ?' })
  await expect(fenetre).toContainText('Vos modifications seront perdues.')
  await fenetre.getByRole('button', { name: 'Quitter sans enregistrer' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/questionnaires$/)
  await expect(page.getByRole('article', { name: 'Avis du formateur' }).locator('.mod-statut-pastille')).toHaveCount(0)
  await page.goto('/bibliotheque/questionnaires/origine-AVIS_FORMATEUR')
  await expect(page.getByRole('textbox', { name: 'Question 1', exact: true })).toHaveValue(avant)
})
