// SCRUM-298 : titre ou qualité de chaque formateur. « Nouveau formateur » : titre obligatoire (CA1) ; un formateur sans
// titre (créé avant cette US, ou depuis une feuille d'émargement) ajouté à une session : alerte orange et « Compléter »
// (CA5) ; « Compléter » dans Parties prenantes : la pastille disparaît et le titre s'affiche (CA4).
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon, emailUnique } from './outils'

const TITRE = 'Formatrice en gestion de projet agile, certifiée PSPO ; 10 ans d’expérience'

async function creer(requete, chemin, data) {
  const reponse = await requete.post(`/api${chemin}`, { data })
  expect(reponse.ok(), await reponse.text()).toBe(true)
  return reponse.json()
}

test('titre ou qualité : obligatoire à la création, alerte dans la session et « Compléter »', async ({ page }) => {
  await creerCompteParApi(page.request)

  // CA1 : sans titre, message sous le champ et rien n'est enregistré ; avec, il s'affiche sous l'e-mail
  await page.goto('/parties-prenantes')
  await page.getByRole('tab', { name: /^Formateurs/ }).click()
  await page.getByRole('button', { name: '+ Nouveau formateur' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Nouveau formateur' })
  await fenetre.getByLabel(/^Prénom/).fill('Léa')
  await fenetre.getByLabel(/^Nom/).fill('Martin')
  await fenetre.getByLabel(/^E-mail/).fill(emailUnique('lea'))
  await fenetre.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(fenetre.getByText('Indiquez le titre ou la qualité du formateur.')).toBeVisible()
  await fenetre.getByRole('textbox', { name: /^Titre ou qualité/ }).fill(TITRE)
  await fenetre.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(fenetre).toHaveCount(0)
  const lea = page.getByRole('list', { name: 'Formateurs' }).getByRole('listitem').filter({ hasText: 'Léa Martin' })
  await expect(lea).toContainText(TITRE)
  await expect(lea.getByText('Titre à compléter')).toHaveCount(0)

  // Session de Léa ; Karim est créé sans titre depuis une feuille d'émargement (formateur « ancien »)
  await creerFormationBrouillon(page, 'Initiation au métier de Business Analyst')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const formateurs = await (await page.request.get('/api/formateurs/')).json()
  const apprenant = await creer(page.request, '/apprenants/', { prenom: 'Paul', nom: 'Garnier', email: emailUnique('paul'), statut: 'PARTICULIER' })
  const session = await creer(page.request, '/sessions/', { formation: formation.id, date_debut: '2030-03-18', date_fin: '2030-03-18',
    duree_heures: '7', modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 8, formateurs: [formateurs[0].id], apprenants: [apprenant.id] })
  const { feuilles } = await (await page.request.get(`/api/sessions/${session.id}/emargement/`)).json()
  await creer(page.request, `/sessions/${session.id}/emargement/${feuilles[0].id}/formateur/`,
    { creer: { nom_complet: 'Karim Haddad', email: emailUnique('karim') } })
  const karim = (await (await page.request.get('/api/formateurs/')).json()).find((f) => f.nom === 'Haddad')
  expect(karim.specialites).toBe('')

  // CA5 : Karim ajouté à la session : l'alerte orange le nomme, sa ligne propose « Compléter »
  await creer(page.request, `/sessions/${session.id}/formateurs/`, { formateurs: [karim.id] })
  await page.goto(`/sessions/${session.id}`)
  await page.getByRole('tab', { name: /^Formateurs/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Le titre ou la qualité de Karim Haddad est vide' }))
    .toContainText('il manquera dans les documents envoyés (programme, convocation, contrat). Complétez-le avant les envois.')
  const ligne = page.getByRole('list', { name: 'Formateurs de la session' }).getByRole('listitem').filter({ hasText: 'Karim Haddad' })
  await expect(ligne.getByText('Titre à compléter')).toBeVisible()
  await expect(ligne.getByRole('button', { name: 'Compléter le titre de Karim Haddad' })).toBeVisible()

  // CA4 : « Compléter » depuis Parties prenantes : la pastille disparaît, le titre s'affiche
  await page.goto('/parties-prenantes')
  await page.getByRole('tab', { name: /^Formateurs/ }).click()
  const ligneKarim = page.getByRole('list', { name: 'Formateurs' }).getByRole('listitem').filter({ hasText: 'Karim Haddad' })
  await expect(ligneKarim.getByText('Titre à compléter')).toBeVisible()
  await ligneKarim.getByRole('button', { name: 'Compléter le titre de Karim Haddad' }).click()
  const titre = page.getByRole('dialog', { name: 'Titre ou qualité du formateur' })
  await titre.getByRole('textbox', { name: /^Titre ou qualité/ }).fill('Consultant en management, 15 ans d’expérience')
  await titre.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Titre enregistré')).toBeVisible()
  await expect(ligneKarim.getByText('Titre à compléter')).toHaveCount(0)
  await expect(ligneKarim).toContainText('Consultant en management, 15 ans d’expérience')
})
