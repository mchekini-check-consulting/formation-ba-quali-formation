// Parcours « Bibliothèque – Créer un document pour une formation » (RG-M30 à RG-M35, critères 1 à 13) : accueil
// (sans « ← Retour » depuis SCRUM-275, carte « Créer un document »), fenêtre, dossier de la formation (vide puis avec ses documents),
// document à signer créé à partir de zéro, questionnaire à partir de zéro, « À partir de la Bibliothèque »
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon, emailUnique } from '../outils'

const fenetre = (page) => page.getByRole('dialog', { name: /^Créer un document/ })

test('créer un document à signer et un questionnaire pour une formation, depuis l’accueil puis depuis son dossier', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Excel intermédiaire')

  // CA2 : première carte « Créer un document » ; SCRUM-275 : accueil sans « ← Retour », titres visibles
  await page.goto('/bibliotheque')
  await expect(page.getByRole('heading', { level: 2, name: 'Vos documents sont prêts' })).toBeVisible()
  await expect(page.getByRole('button', { name: '← Retour' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Formations' })).toBeVisible()
  const premiere = page.locator('.bib-tuiles > *').first()
  await expect(premiere).toHaveText('Créer un documentpour une formation')
  await expect(premiere).toHaveCSS('border-top-style', 'dashed')

  // CA3, CA12 : la fenêtre, le focus dans Nom
  await premiere.click()
  await expect(fenetre(page)).toBeVisible()
  await expect(fenetre(page).getByLabel('Formation', { exact: true })).toHaveValue(/\d+/)
  await expect(fenetre(page).getByRole('radio', { name: /^Document/ })).toHaveAttribute('aria-checked', 'true')
  await expect(fenetre(page).getByLabel('Nom du document')).toBeFocused()
  await expect(fenetre(page).getByRole('checkbox', { name: /Ce document doit être signé/ })).not.toBeChecked()
  // CA12 : flèche droite -> Questionnaire ; Échap ferme
  await fenetre(page).getByRole('radio', { name: /^Document/ }).press('ArrowRight')
  await expect(fenetre(page).getByRole('radio', { name: /^Questionnaire/ })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(fenetre(page)).toHaveCount(0)

  // CA5 : sans nom, message et rien n'est créé
  await premiere.click()
  await fenetre(page).getByRole('button', { name: 'Créer' }).click()
  await expect(fenetre(page).getByRole('alert')).toHaveText('Donnez un nom au document.')
  await expect(page).toHaveURL(/\/bibliotheque$/)

  // CA7, CA8 : document à signer à partir de zéro -> éditeur avec la carte « Signature électronique »
  await fenetre(page).getByLabel('Nom du document').fill('Règlement intérieur')
  await fenetre(page).getByRole('checkbox', { name: /Ce document doit être signé/ }).check()
  await fenetre(page).getByRole('button', { name: 'Créer' }).click()
  await expect(page.getByRole('textbox', { name: 'Règlement intérieur' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Fil d\'Ariane' })).toHaveText('Bibliothèque › Excel intermédiaire › Règlement intérieur')
  await expect(page.getByRole('region', { name: 'Signature électronique' })).toBeVisible()
  // CA9 : jamais « Rétablir » ni « Voir le document type »
  await expect(page.getByRole('button', { name: /Voir le document type|Voir le modèle d’origine|Rétablir le/ })).toHaveCount(0)
  // CA7 : « Enregistrer » crée le document
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('« Règlement intérieur » créé pour la formation « Excel intermédiaire ».')).toBeVisible()

  // CA7, CA8, CA9 : dans le dossier, avec « À signer », sans « Rétablir » ; un seul bouton « Créer un document » (CA4)
  await expect(page).toHaveURL(/\/bibliotheque\/formations\/\d+$/)
  const reglement = page.getByRole('article', { name: 'Règlement intérieur' })
  await expect(reglement.getByText('À signer')).toBeVisible()
  await expect(reglement.getByRole('button', { name: /Rétablir/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Créer un document/ })).toHaveCount(1)

  // CA4 : depuis le dossier, la fenêtre n'a pas le champ Formation et porte le nom de la formation
  await page.getByRole('button', { name: /Créer un document/ }).click()
  await expect(fenetre(page).getByRole('heading')).toHaveText('Créer un document · Excel intermédiaire')
  await expect(fenetre(page).getByLabel('Formation', { exact: true })).toHaveCount(0)

  // CA7 : questionnaire à partir de zéro ; « Retour » sans enregistrer ne crée rien
  await fenetre(page).getByRole('radio', { name: /^Questionnaire/ }).click()
  await fenetre(page).getByLabel('Nom du questionnaire').fill('Avis à chaud')
  await fenetre(page).getByRole('button', { name: 'Créer' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Avis à chaud/ })).toBeVisible()
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(page.getByRole('article', { name: 'Avis à chaud' })).toHaveCount(0)

  // Puis enregistré : il apparaît dans le dossier
  await page.getByRole('button', { name: /Créer un document/ }).click()
  await fenetre(page).getByRole('radio', { name: /^Questionnaire/ }).click()
  await fenetre(page).getByLabel('Nom du questionnaire').fill('Avis à chaud')
  await fenetre(page).getByRole('button', { name: 'Créer' }).click()
  await page.getByRole('textbox', { name: 'Question 1', exact: true }).fill('Êtes-vous satisfait ?')
  await page.getByRole('textbox', { name: 'Réponse 1 de la question 1' }).fill('Oui')
  await page.getByRole('textbox', { name: 'Réponse 2 de la question 1' }).fill('Non')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByRole('article', { name: 'Avis à chaud' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Avis à chaud' }).getByRole('button', { name: /Rétablir/ })).toHaveCount(0)

  // CA6 : « À partir de la Bibliothèque » : seulement les documents types sans version pour la formation
  await page.getByRole('button', { name: /Créer un document/ }).click()
  await fenetre(page).getByRole('radio', { name: /À partir de la Bibliothèque/ }).check()
  await expect(fenetre(page).getByLabel('Modèle').locator('option')).toHaveCount(10) // RG-M01 : 9 documents types ; SCRUM-297 : + le règlement intérieur
  await fenetre(page).getByLabel('Modèle').selectOption({ label: 'Convocation' })
  await fenetre(page).getByRole('button', { name: 'Créer' }).click()
  await expect(page).toHaveURL(/\/convocation\/nouveau$/)
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await page.goto('/bibliotheque')
  await page.getByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' }).click()
  await expect(page.getByRole('article', { name: 'Convocation' })).toBeVisible()
  await page.getByRole('button', { name: /Créer un document/ }).click()
  await fenetre(page).getByRole('radio', { name: /À partir de la Bibliothèque/ }).check()
  await expect(fenetre(page).getByLabel('Modèle').locator('option')).toHaveCount(9) // SCRUM-297 : + le règlement intérieur
  await expect(fenetre(page).getByLabel('Modèle').locator('option', { hasText: 'Convocation' })).toHaveCount(0)
})

test('CA10 : une formation sans document propre s’ouvre avec le message et le bouton « Créer un document »', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Management d’équipe')
  await page.goto('/bibliotheque')
  await page.locator('.bib-tuile-creer').click()
  await expect(fenetre(page).getByLabel('Formation', { exact: true })).toHaveValue(/\d+/)
  const id = await fenetre(page).getByLabel('Formation', { exact: true }).inputValue()
  await page.goto(`/bibliotheque/formations/${id}`)
  await expect(page.getByText('Aucun document propre à cette formation')).toBeVisible()
  await expect(page.getByRole('button', { name: /Créer un document/ })).toHaveCount(1)
})

test('CA11 : la page Questionnaires n’a ni « Créer » ni « Importer » ; la page Quiz les garde', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/questionnaires')
  await expect(page.getByRole('article').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^Créer|^Importer/ })).toHaveCount(0)
  await page.goto('/bibliotheque/quiz')
  await expect(page.getByRole('button', { name: 'Créer un quiz' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Importer mon quiz' })).toBeVisible()
})

test('CA13 : dans la session, « Choisir dans mes modèles » propose les documents créés pour la formation, « À signer » s’ils ont une signature', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Excel intermédiaire')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const apprenant = await page.request.post('/api/apprenants/', { data: { prenom: 'Camille', nom: 'Dupont', email: emailUnique('apprenant'), statut: 'INDEPENDANT' } })
  const formateur = await page.request.post('/api/formateurs/', { data: { specialites: 'Formateur certifié', prenom: 'Nadia', nom: 'Benali', email: emailUnique('formatrice') } })
  const session = await page.request.post('/api/sessions/', { data: {
    formation: formation.id, date_debut: '2030-01-12', date_fin: '2030-01-13', duree_heures: '14', modalite: 'PRESENTIEL',
    lieu: 'Lyon', nombre_places: 8, formateurs: [(await formateur.json()).id], apprenants: [(await apprenant.json()).id] } })
  expect(session.status(), await session.text()).toBe(201)
  const signature = { signataires: ['organisme'], ordre: 'libre', verification: 'email', expiration_jours: 14, relance_jours: 3 }
  for (const [nom, signe] of [['Règlement intérieur', signature], ['Charte qualité', null]]) {
    const cree = await page.request.post(`/api/formations/${formation.id}/documents/`, { data: {
      type: 'DOCUMENT', depart: 'ZERO', nom, contenu: `<h1>${nom}</h1>`, signature: signe } })
    expect(cree.status(), await cree.text()).toBe(201)
  }

  await page.goto(`/sessions/${(await session.json()).id}`)
  await page.getByRole('tab', { name: 'Documents' }).click()
  await page.getByRole('button', { name: '+ Ajouter un document' }).click()
  await page.getByRole('dialog', { name: 'Ajouter un envoi' }).getByRole('button', { name: 'Choisir dans mes modèles' }).click()
  const choix = page.getByRole('dialog', { name: 'Choisir dans mes modèles' })
  // SCRUM-284 : affichage de la Bibliothèque ; dossier de la formation de la session, puis documents types
  const carte = (nom) => choix.getByRole('article', { name: nom })
  await choix.getByRole('button', { name: /^Ouvrir le dossier Excel intermédiaire/ }).click()
  await expect(carte('Règlement intérieur')).toContainText('Créé pour la formation')
  await expect(carte('Règlement intérieur').getByText('À signer')).toBeVisible()
  await expect(carte('Charte qualité').getByText('À signer')).toHaveCount(0)
  await choix.getByRole('button', { name: 'Mes modèles' }).click()
  await choix.getByRole('button', { name: /^Documents types/ }).click()
  await expect(carte('Convention de formation')).toBeVisible()
  // Questionnaires et quiz créés pour la formation : pas ici (décision BA, autres onglets plus tard)
  await expect(choix.getByRole('button', { name: /signature/i })).toHaveCount(0)
})
