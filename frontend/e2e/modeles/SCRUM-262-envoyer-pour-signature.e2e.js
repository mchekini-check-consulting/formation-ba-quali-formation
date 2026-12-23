// Parcours « Envoyer un document pour signature depuis la Bibliothèque » (SCRUM-262) : bouton sur la convention (pas
// sur le programme), fenêtre avec la session, les entreprises, « Information manquante » puis « Compléter », réglages.
// Le backend des tests n'est pas branché sur Yousign : l'envoi réel est vérifié par les tests du backend (Yousign simulé).
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon, emailUnique, siretUnique } from '../outils'

const ZONES = '<div class="sigz" data-signataires="entreprise,organisme" data-ordre="libre"><div class="sigz-g">'
  + '<div class="sgb"><p class="sgt">Pour l’entreprise</p><p class="sgl">Signature</p></div>'
  + '<div class="sgb"><p class="sgt">Pour l’organisme</p><p class="sgl">Signature</p></div></div></div>'
const REGLAGE = { signataires: ['entreprise', 'organisme'], ordre: 'libre', verification: 'email', expiration_jours: 14, relance_jours: 3 }

async function creer(requete, chemin, data, methode = 'post') {
  const reponse = await requete[methode](`/api${chemin}`, { data })
  expect(reponse.ok(), await reponse.text()).toBe(true)
  return reponse.json()
}

test('envoyer la convention : session, entreprises, « Compléter » l’e-mail du signataire, réglages', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Management d’équipe')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  // Entreprise sans e-mail d'interlocuteur : « Information manquante : e-mail »
  const cobalt = await creer(page.request, '/entreprises/', { raison_sociale: 'Cobalt Industrie', siret: siretUnique(),
    adresse: '1 rue de Lyon', code_postal: '69001', ville: 'Lyon', interlocuteur_prenom: 'Julie', interlocuteur_nom: 'Roux' })
  const apprenant = await creer(page.request, '/apprenants/', { prenom: 'Lucas', nom: 'Petit', email: emailUnique('lucas'),
    statut: 'SALARIE', entreprise_id: cobalt.id })
  const formateur = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Claire', nom: 'Martin', email: emailUnique('claire') })
  await creer(page.request, '/sessions/', { formation: formation.id, formateurs: [formateur.id], date_debut: '2027-01-12', date_fin: '2027-01-13',
    duree_heures: '14', modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 8, apprenants: [apprenant.id] })
  await creer(page.request, '/modeles/CONVENTION', { contenu: `<h1>CONVENTION</h1><p>{{client_nom}}</p>${ZONES}`,
    signature: REGLAGE }, 'put')

  // CA1 : pas de bouton sur le programme
  await page.goto('/bibliotheque/documents-types/programme')
  await expect(page.getByRole('textbox', { name: 'Programme de la formation' })).toBeVisible()
  await expect(page.getByRole('button', { name: /pour signature/ })).toHaveCount(0)

  // CA1 : bouton sur la convention, après « Enregistrer »
  await page.goto('/bibliotheque/documents-types/convention')
  await page.getByRole('button', { name: 'Envoyer pour signature' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Envoyer pour signature' })
  await expect(fenetre.getByText('Bibliothèque · version envoyée : Personnalisé')).toBeVisible()
  await expect(fenetre.getByLabel('Session')).toContainText('Management d’équipe')

  // CA4 + CA7 : l'entreprise de la session, grisée tant que son signataire n'a pas d'e-mail ; « Compléter »
  const ligne = fenetre.locator('.ens-personne', { hasText: 'Cobalt Industrie' })
  await expect(ligne.getByText('Information manquante : e-mail')).toBeVisible()
  await expect(ligne.getByRole('checkbox')).toBeDisabled()
  await ligne.getByRole('button', { name: 'Compléter' }).click()
  await fenetre.getByLabel('E-mail').fill('julie.roux@cobalt-test.fr')
  await fenetre.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(fenetre.locator('.ens-personne', { hasText: 'Cobalt Industrie' }).getByRole('checkbox')).toBeChecked()

  // CA8 : « Modifier les réglages » ; « Sans code » : avertissement
  await fenetre.getByRole('button', { name: 'Modifier les réglages' }).click()
  await fenetre.getByLabel('Vérification du signataire').selectOption('aucune')
  await expect(fenetre.getByText('Sans code, la preuve de signature est plus faible.')).toBeVisible()
  await expect(fenetre.getByRole('button', { name: 'Envoyer 1 pour signature' })).toBeEnabled()
})
