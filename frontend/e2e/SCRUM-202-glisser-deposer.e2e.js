// SCRUM-202 : dans la fenêtre « Quels envois voulez-vous garder ? », glisser-déposer un fichier sur une ligne
// « document » l'ajoute à cette ligne (dans un vrai navigateur : événements dragenter, dragover, drop avec un fichier)
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { creerCompteParApi, creerFormationBrouillon, emailUnique } from './outils'

// Fichier PDF réel sur le disque, pour le vrai glisser-déposer du navigateur
const FICHIER = join(mkdtempSync(join(tmpdir(), 'depot-')), 'convocation-signee.pdf')
writeFileSync(FICHIER, '%PDF-1.4 test')

async function creer(requete, chemin, data) {
  const reponse = await requete.post(`/api${chemin}`, { data })
  expect(reponse.ok(), await reponse.text()).toBe(true)
  return reponse.json()
}

// Glisse un fichier de l'ordinateur sur `cible` (survol puis dépôt), comme le ferait le navigateur
async function deposer(page, cible, nom, contenu = '%PDF-1.4', type = 'application/pdf') {
  const transfert = await page.evaluateHandle(({ nom, contenu, type }) => {
    const dt = new DataTransfer()
    dt.items.add(new File([contenu], nom, { type }))
    return dt
  }, { nom, contenu, type })
  await cible.dispatchEvent('dragenter', { dataTransfer: transfert })
  await cible.dispatchEvent('dragover', { dataTransfer: transfert })
  return transfert
}

test('glisser-déposer un fichier sur une ligne du plan type l’ajoute à cette ligne', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Excel avancé')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const apprenant = await creer(page.request, '/apprenants/', { prenom: 'Paul', nom: 'Garnier', email: emailUnique('paul'), statut: 'PARTICULIER' })
  const formateur = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Nadia', nom: 'Benali', email: emailUnique('nadia') })
  const session = await creer(page.request, '/sessions/', { formation: formation.id, date_debut: '2030-03-18', date_fin: '2030-03-20',
    duree_heures: '21', modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 8, formateurs: [formateur.id], apprenants: [apprenant.id] })

  await page.goto(`/sessions/${session.id}`)
  await page.getByRole('tab', { name: 'Documents' }).click()
  await page.getByRole('button', { name: 'Choisir le plan d’envoi' }).click()
  await page.getByRole('button', { name: /Partir du plan type/ }).click()
  const plan = page.getByRole('dialog', { name: 'Quels envois voulez-vous garder ?' })
  await expect(plan.getByText('12 documents à ajouter')).toBeVisible()

  // Vrai glisser-déposer du navigateur (comme un fichier glissé depuis l'Explorateur Windows : copie, déplacement ou
  // lien autorisés). Survol : la ligne est mise en évidence ; dépôt : le fichier s'ajoute, le compteur diminue
  const convocation = plan.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Garder Convocation' }) })
  await convocation.scrollIntoViewIfNeeded()
  const boite = await convocation.locator('.pt-quoi').boundingBox()
  const x = boite.x + boite.width / 2
  const y = boite.y + boite.height / 2
  const cdp = await page.context().newCDPSession(page)
  const glisse = { items: [], files: [FICHIER], dragOperationsMask: 19 }
  await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data: glisse })
  await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data: glisse })
  await expect(convocation).toHaveClass(/pt-survol/)
  await cdp.send('Input.dispatchDragEvent', { type: 'drop', x, y, data: glisse })
  await expect(convocation.getByText('convocation-signee.pdf')).toBeVisible()
  await expect(convocation.getByRole('button', { name: 'Retirer convocation-signee.pdf' })).toBeVisible()
  await expect(convocation).not.toHaveClass(/pt-survol/)
  await expect(plan.getByText('11 documents à ajouter')).toBeVisible()

  // Dépôt sur le texte de la ligne (un élément à l'intérieur) : même résultat
  const devis = plan.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Garder Devis' }) })
  const surLeNom = devis.getByText('Devis', { exact: true })
  const t2 = await deposer(page, surLeNom, 'devis.pdf')
  await surLeNom.dispatchEvent('drop', { dataTransfer: t2 })
  await expect(devis.getByText('devis.pdf')).toBeVisible()

  // Format refusé : message clair, rien n'est ajouté
  const programme = plan.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Garder Programme' }) })
  const t3 = await deposer(page, programme, 'outil.exe', 'MZ', 'application/octet-stream')
  await programme.dispatchEvent('drop', { dataTransfer: t3 })
  await expect(plan.getByRole('alert')).toContainText('"outil.exe" : Format non accepté. Utilisez un PDF, un Word ou une image.')
  await expect(programme.getByRole('button', { name: 'Ajouter le document : Programme' })).toBeVisible()

  // Ligne questionnaire : le dépôt n'est pas proposé
  const analyse = plan.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Garder Analyse du besoin' }) })
  const t4 = await deposer(page, analyse, 'analyse.pdf')
  await expect(analyse).not.toHaveClass(/pt-survol/)
  await analyse.dispatchEvent('drop', { dataTransfer: t4 })
  await expect(analyse.getByRole('button', { name: 'Choisir un questionnaire : Analyse du besoin' })).toBeVisible()

  // Fichier lâché à côté d'une ligne (vrai glisser-déposer, sur le titre) : curseur « interdit », le navigateur ne
  // l'ouvre pas, la page reste sur la fiche et rien n'est ajouté
  const titre = await plan.getByRole('heading', { name: 'Quels envois voulez-vous garder ?' }).boundingBox()
  const ailleurs = { x: titre.x + 20, y: titre.y + titre.height / 2 }
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, ...ailleurs, data: glisse })
  await expect(page).toHaveURL(new RegExp(`/sessions/${session.id}$`))
  await expect(plan.getByText('10 documents à ajouter')).toBeVisible()

  // Frise de l'onglet Documents : glisser un fichier sur la carte d'un envoi « Document à ajouter » l'ajoute aussi
  await plan.getByRole('button', { name: /^Créer \d+ envois$/ }).click()
  await expect(page.getByRole('heading', { name: /Envois programmés/ })).toBeVisible()
  const carte = page.getByRole('listitem', { name: 'Envoi « Programme »' })
  await expect(carte.getByText('Document à ajouter')).toBeVisible()
  await carte.scrollIntoViewIfNeeded()
  const zone = await carte.boundingBox()
  const surCarte = { x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 }
  await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...surCarte, data: glisse })
  await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...surCarte, data: glisse })
  await expect(carte).toHaveClass(/pt-survol/)
  await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...surCarte, data: glisse })
  await expect(carte.getByRole('button', { name: 'convocation-signee.pdf' })).toBeVisible()
  await expect(carte.getByText('Document à ajouter')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/sessions/${session.id}$`))
})
