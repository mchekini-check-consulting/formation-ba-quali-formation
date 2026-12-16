// Parcours « Passer de « Modèles » à « Bibliothèque » » (SCRUM-234, remplace le parcours de SCRUM-210) : 3 rubriques,
// tuile d'une formation après la création de son modèle (RG35), dossier, retour, vocabulaire « document type »
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon } from '../outils'

test('Bibliothèque : 3 rubriques, tuile de la formation après « Enregistrer » d’un modèle de la formation, dossier', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Excel intermédiaire')
  await creerFormationBrouillon(page, 'Management d’équipe')

  // CA1 : le menu ouvre la Bibliothèque et ses 3 rectangles ; pas encore de formation avec un élément propre (RG60)
  await page.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'Bibliothèque' }).click()
  await expect(page).toHaveURL(/\/bibliotheque$/)
  // Accueil-Bibliotheque-nouveau : bandeau « Vos documents sont prêts » ; chaque carte : nombre, nom, phrase, exemples, lien
  await expect(page.getByRole('heading', { level: 2, name: 'Vos documents sont prêts' })).toBeVisible()
  const rubriques = page.getByRole('navigation', { name: 'Rubriques de la Bibliothèque' }).getByRole('link')
  await expect(rubriques).toHaveText([/^\d+ modèles?Documents types.*Voir les documents\s*$/,
    /^\d+ questionnaires?Questionnaires.*Voir les questionnaires\s*$/, /^\d+ quizQuiz.*(Créer un premier quiz|Voir les quiz)\s*$/])
  // RG-M01 : la grille ne contient que la carte « Créer un document » (attendue d'abord : la liste est chargée)
  await expect(page.locator('.bib-tuile-creer')).toBeVisible()
  await expect(page.getByRole('link', { name: /Ouvrir le dossier/ })).toHaveCount(0)

  // « Documents types » ouvre la liste des documents ; CA5 : « document type », jamais « modèle générique »
  await rubriques.filter({ hasText: 'Documents types' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/documents-types$/)
  await expect(page.getByRole('navigation', { name: "Fil d'Ariane" })).toHaveText('Bibliothèque › Documents types')
  await page.getByRole('article', { name: 'Convocation' }).getByRole('button', { name: 'Dupliquer' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Dupliquer « Convocation »' })
  await expect(fenetre).toContainText('Créer une version propre à une formation, à partir de ce document type. L’original ne change pas.')
  await fenetre.getByRole('combobox', { name: 'Formation' }).selectOption({ label: 'Excel intermédiaire' })
  await fenetre.getByRole('button', { name: 'Créer le modèle de la formation' }).click()
  await expect(page.locator('body')).not.toContainText(/mod[eè]les? g[ée]n[ée]riques?/i)

  // CA4 / RG35 : « Enregistrer » ramène sur la Bibliothèque, avec le message et la tuile de la formation
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page).toHaveURL(/\/bibliotheque$/)
  await expect(page.getByText('Modèle de la formation « Excel intermédiaire » créé.', { exact: true })).toBeVisible()
  // CA2 : tuile carrée avec les initiales et le nom ; la formation sans modèle n'a pas de tuile
  const tuile = page.getByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' })
  await expect(tuile).toContainText('EI')
  await expect(tuile).toContainText('Excel intermédiaire')
  await expect(page.getByRole('link', { name: 'Ouvrir le dossier Management d’équipe' })).toHaveCount(0)

  // RG30 : la tuile ouvre le dossier (« Bibliothèque › Nom de la formation ») ; « ← Retour » ramène à la Bibliothèque
  await tuile.click()
  await expect(page.getByRole('navigation', { name: "Fil d'Ariane" })).toHaveText('Bibliothèque › Excel intermédiaire')
  await expect(page.getByRole('article', { name: 'Convocation' })).toBeVisible()
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(page).toHaveURL(/\/bibliotheque$/)

  // Questionnaires et Quiz : rubriques vides jusqu'à SCRUM-235
  await rubriques.filter({ hasText: 'Quiz' }).click()
  await expect(page.getByRole('navigation', { name: "Fil d'Ariane" })).toHaveText('Bibliothèque › Quiz')

  // L'ancienne adresse du menu « Modèles » renvoie vers la Bibliothèque
  await page.goto('/modeles/generiques')
  await expect(page).toHaveURL(/\/bibliotheque\/documents-types$/)
})

test('un autre organisme ne voit pas les tuiles des formations des autres', async ({ browser }) => {
  const contexteA = await browser.newContext()
  const pageA = await contexteA.newPage()
  await creerCompteParApi(pageA.request)
  await creerFormationBrouillon(pageA, 'Formation du compte A')
  const [formation] = await (await pageA.request.get('/api/formations/')).json()
  const creation = await pageA.request.post(`/api/formations/${formation.id}/modeles/CONVOCATION/`, { data: { contenu: '<p>Convocation A</p>' } })
  expect(creation.status()).toBe(201)
  await pageA.goto('/bibliotheque')
  await expect(pageA.getByRole('link', { name: 'Ouvrir le dossier Formation du compte A' })).toBeVisible()

  const contexteB = await browser.newContext()
  const pageB = await contexteB.newPage()
  await creerCompteParApi(pageB.request)
  await pageB.goto('/bibliotheque')
  await expect(pageB.getByRole('link', { name: 'Documents types' })).toBeVisible()
  await expect(pageB.getByRole('link', { name: /^Ouvrir le dossier/ })).toHaveCount(0)

  await contexteA.close()
  await contexteB.close()
})
