export const RECENT_RECORD_LIMIT = 30

const DB_NAME = 'config-table'
const DB_VERSION = 1
const STORE = 'recent-local-files'

export interface RecentFileHandle {
  kind: 'file'
  name: string
  getFile: () => Promise<File>
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>
  isSameEntry?: (other: RecentFileHandle) => Promise<boolean>
}

export interface RecentLocalFile {
  id: number
  name: string
  handle: RecentFileHandle
  openedAt: number
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      console.error('打开本地文件记录库失败', request.error)
      reject(request.error ?? new Error('打开本地文件记录库失败'))
    }
  })
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('本地文件记录读写失败'))
  })
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('本地文件记录事务失败'))
    tx.onabort = () => reject(tx.error ?? new Error('本地文件记录事务已中止'))
  })
}

async function readAll(db: IDBDatabase): Promise<RecentLocalFile[]> {
  const tx = db.transaction(STORE, 'readonly')
  const done = transactionDone(tx)
  const rows = await requestToPromise(tx.objectStore(STORE).getAll())
  await done
  return (rows as RecentLocalFile[]).sort((a, b) => b.openedAt - a.openedAt || b.id - a.id)
}

export async function listRecentLocalFiles(): Promise<RecentLocalFile[]> {
  try {
    const db = await openDb()
    try {
      return (await readAll(db)).slice(0, RECENT_RECORD_LIMIT)
    } finally {
      db.close()
    }
  } catch (error) {
    console.error('读取最近本地文件失败', error)
    return []
  }
}

export async function rememberLocalFile(handle: RecentFileHandle): Promise<void> {
  const db = await openDb()
  try {
    const existing = await readAll(db)
    const duplicateIds: number[] = []
    for (const item of existing) {
      try {
        if (await item.handle.isSameEntry?.(handle)) duplicateIds.push(item.id)
      } catch (error) {
        console.warn('比较本地文件记录失败', error)
      }
    }

    const writeTx = db.transaction(STORE, 'readwrite')
    const writeDone = transactionDone(writeTx)
    const store = writeTx.objectStore(STORE)
    for (const id of duplicateIds) store.delete(id)
    store.add({ name: handle.name, handle, openedAt: Date.now() })
    await writeDone

    const overflow = (await readAll(db)).slice(RECENT_RECORD_LIMIT)
    if (overflow.length === 0) return
    const trimTx = db.transaction(STORE, 'readwrite')
    const trimDone = transactionDone(trimTx)
    for (const item of overflow) trimTx.objectStore(STORE).delete(item.id)
    await trimDone
  } catch (error) {
    console.error('记录本地文件失败', error)
    throw error
  } finally {
    db.close()
  }
}

export async function forgetLocalFile(id: number): Promise<void> {
  const db = await openDb()
  try {
    const tx = db.transaction(STORE, 'readwrite')
    const done = transactionDone(tx)
    tx.objectStore(STORE).delete(id)
    await done
  } catch (error) {
    console.error('移除本地文件记录失败', error)
    throw error
  } finally {
    db.close()
  }
}
