import { ref } from 'vue'
import { defineStore } from 'pinia'
import { apolloClient } from '@/shared/graphql/apolloClient'
import { projects as mockProjects } from '@/features/projects/services/mockProjects'
import {
  CREATE_PROJECT,
  EDIT_PROJECT,
  DELETE_PROJECT,
  GET_PROJECT,
  GET_PROJECT_DETAIL,
  GET_PROJECT_BOARD,
  LIST_PROJECT,
  LIST_PROJECTS,
  CHOICES,
  CREATE_MILESTONE,
  EDIT_MILESTONE,
  DELETE_MILESTONE,
  CREATE_TASK,
  EDIT_TASK,
  UPDATE_TASK_STATUS,
  LIST_PROJECT_STATUS_OPTIONS,
  UPDATE_PROJECT_STATUS,
  DELETE_TASK,
  LOCK_PROJECT,
  UNLOCK_PROJECT,
  LOCK_TASK,
  UNLOCK_TASK,
  RECALCULATE_PROJECT,
  LIST_UNIT,
  LIST_PROJECT_ROLE,
  CREATE_PROJECT_UNIT,
  EDIT_PROJECT_UNIT,
  DELETE_PROJECT_UNIT,
  LIST_EMPLOYEE,
  CREATE_TASK_ASSIGNMENT,
  DELETE_TASK_ASSIGNMENT,
  CREATE_TASK_COMMENT,
  CREATE_ATTACHMENT,
} from '@/features/projects/graphql'
import { graphqlUpload } from '@/shared/graphql/uploadClient'

/** The parent-project picker shows 10 rows; the search narrows it server-side. */
const PICKER_PAGE_SIZE = 10

/** Turn an Apollo/GraphQL error into a user-friendly message. */
function toMessage(err, fallback) {
  return err?.graphQLErrors?.[0]?.message || fallback
}

/**
 * Project store.
 *
 * List/detail still read mock data (`projects`); create is wired to the real
 * GraphQL gateway. The remaining reads migrate to `listProject`/`getProject`
 * the same way.
 */
export const useProjectStore = defineStore('project', () => {
  const projects = ref([...mockProjects])
  const items = ref([]) // current page of the real list
  const pagination = ref({
    count: 0,
    currentPage: 1,
    hasNext: false,
    hasPrev: false,
    totalPages: 1,
  })
  const loading = ref(false)
  const saving = ref(false)
  const error = ref('')

  function getById(id) {
    return projects.value.find((p) => p.id === id) ?? null
  }

  /**
   * Fetch a page of projects (detailed shape for the table + kanban).
   * `unitIds` scopes the list to the signed-in employee's units (ids from
   * `pm_profile` → employee.units). Empty/none → sent as null (no unit filter).
   * @param {{ page?: number, pageSize?: number, search?: string, unitIds?: number[] }} [params]
   */
  async function fetchProjects({
    page = null,
    pageSize = null,
    search = null,
    unitIds = null,
  } = {}) {
    loading.value = true
    error.value = ''
    try {
      const { data } = await apolloClient.query({
        query: LIST_PROJECTS,
        variables: {
          params: { page, pageSize, search, unitIds: unitIds?.length ? unitIds : null },
        },
        fetchPolicy: 'network-only',
      })

      const result = data?.listProject?.data
      items.value = result?.results ?? []
      pagination.value = {
        count: result?.count ?? 0,
        currentPage: result?.currentPage ?? 1,
        hasNext: result?.hasNext ?? false,
        hasPrev: result?.hasPrev ?? false,
        totalPages: result?.totalPages ?? 1,
      }
      return items.value
    } catch (err) {
      error.value = toMessage(err, 'Gagal memuat data project.')
      throw new Error(error.value)
    } finally {
      loading.value = false
    }
  }

  /**
   * Create a project.
   * @param {{ name, prefix, description, startDate, expectedEndDate, parentId,
   *   projectCategory, projectMode, units, attachments }} input
   *   `units` is [{ unitId, roleId }]; `attachments` is [{ files, projectId, taskId }].
   * @returns created `{ id, name, prefix }`
   */
  async function createProject(input) {
    saving.value = true
    error.value = ''
    try {
      const { data } = await apolloClient.mutate({
        mutation: CREATE_PROJECT,
        variables: { input },
      })
      return data?.createProject?.data ?? null
    } catch (err) {
      error.value = toMessage(err, 'Gagal menyimpan project.')
      throw new Error(error.value)
    } finally {
      saving.value = false
    }
  }

  /** Soft-delete a project by id (hard is always false). */
  async function deleteProject(id) {
    saving.value = true
    error.value = ''
    try {
      const { data } = await apolloClient.mutate({
        mutation: DELETE_PROJECT,
        variables: { deleteProjectId: Number(id), hard: false },
      })
      return data?.deleteProject?.data ?? null
    } catch (err) {
      error.value = toMessage(err, 'Gagal menghapus project.')
      throw new Error(error.value)
    } finally {
      saving.value = false
    }
  }

  /**
   * Fetch a single project by id via a given query (default: the full GET_PROJECT).
   *
   * Uses `no-cache` (not `network-only`): the response is returned exactly as the
   * server sends it, without a round-trip through the InMemoryCache. Nested computed
   * objects like `metric` (no stable `id`) can get dropped on cache read-back, which
   * made the metric panel render empty even though the raw query returns data.
   */
  async function fetchProjectWith(query, id) {
    error.value = ''
    try {
      const { data } = await apolloClient.query({
        query,
        variables: { getProjectId: Number(id) },
        fetchPolicy: 'no-cache',
      })
      return data?.getProject?.data ?? null
    } catch (err) {
      error.value = toMessage(err, 'Gagal memuat detail project.')
      throw new Error(error.value)
    }
  }

  /** Full project (all milestone/task fields) — used by the Edit form and post-create fill. */
  const fetchProject = (id) => fetchProjectWith(GET_PROJECT, id)

  /** Light project for the Detail page (minimal task fields). */
  const fetchProjectDetail = (id) => fetchProjectWith(GET_PROJECT_DETAIL, id)

  /** Board project for the Kanban (tasks with their currentStatus). */
  const fetchProjectBoard = (id) => fetchProjectWith(GET_PROJECT_BOARD, id)

  /**
   * Update a project. Same input shape as `createProject`, plus the target id.
   * @param {number|string} id
   * @param {object} input
   * @returns updated `{ id, name, prefix }`
   */
  async function updateProject(id, input) {
    saving.value = true
    error.value = ''
    try {
      const { data } = await apolloClient.mutate({
        mutation: EDIT_PROJECT,
        variables: { editProjectId: Number(id), input },
      })
      return data?.editProject?.data ?? null
    } catch (err) {
      error.value = toMessage(err, 'Gagal memperbarui project.')
      throw new Error(error.value)
    } finally {
      saving.value = false
    }
  }

  /**
   * Sync a project's units against what is saved, one mutation per change.
   * Rows are matched by unitId: a saved unit missing from `rows` is deleted, a
   * saved unit whose role changed is edited, and an unsaved unit is created.
   * (editProject cannot do this: ProjectUnitInput has no id, so sending `units`
   * there re-creates existing rows → "duplicate entry".)
   * @param {number|string} projectId
   * @param {Array<{ id, unitId, roleId }>} saved  units currently stored on the backend
   * @param {Array<{ unitId, roleId }>} rows       units wanted after the edit
   * @returns the synced list `[{ id, unitId, roleId }]`
   */
  async function syncProjectUnits(projectId, saved, rows) {
    const pid = Number(projectId)
    const savedByUnit = new Map(saved.map((s) => [Number(s.unitId), s]))
    const wanted = rows.map((r) => ({ unitId: Number(r.unitId), roleId: Number(r.roleId) }))
    const wantedUnits = new Set(wanted.map((w) => w.unitId))
    const result = []
    try {
      for (const s of saved) {
        if (wantedUnits.has(Number(s.unitId))) continue
        await apolloClient.mutate({
          mutation: DELETE_PROJECT_UNIT,
          variables: { deleteProjectUnitId: Number(s.id), hard: false },
        })
      }
      for (const w of wanted) {
        const input = { projectId: pid, unitId: w.unitId, roleId: w.roleId }
        const existing = savedByUnit.get(w.unitId)
        if (existing) {
          if (Number(existing.roleId) !== w.roleId) {
            await apolloClient.mutate({
              mutation: EDIT_PROJECT_UNIT,
              variables: { editProjectUnitId: Number(existing.id), input },
            })
          }
          result.push({ id: existing.id, ...w })
        } else {
          const { data } = await apolloClient.mutate({
            mutation: CREATE_PROJECT_UNIT,
            variables: { input },
          })
          result.push({ id: data?.createProjectUnit?.data?.id, ...w })
        }
      }
      return result
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal menyimpan unit project.'))
    }
  }

  /**
   * Create a milestone under a project.
   * @param {{ projectId, name, description, expectedStartDate, expectedEndDate,
   *   isCounted, order, dependsOnIds }} input
   * @returns created `{ id, name }`
   */
  async function createMilestone(input) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: CREATE_MILESTONE,
        variables: { input },
      })
      return data?.createProjectMilestone?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal menyimpan milestone.'))
    }
  }

  /**
   * Update an existing milestone. Same input shape as `createMilestone`, plus id.
   * @returns updated `{ id, name }`
   */
  async function updateMilestone(id, input) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: EDIT_MILESTONE,
        variables: { editProjectMilestoneId: Number(id), input },
      })
      return data?.editProjectMilestone?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal memperbarui milestone.'))
    }
  }

  /** Soft-delete a milestone by id (hard is always false). */
  async function deleteMilestone(id) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: DELETE_MILESTONE,
        variables: { deleteProjectMilestoneId: Number(id), hard: false },
      })
      return data?.deleteProjectMilestone?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal menghapus milestone.'))
    }
  }

  /**
   * Create a task (associated via its milestone/parent — TaskInput has no projectId).
   * @param {{ title, description, priority, dueDate, milestoneId, parentId,
   *   taskType, order }} input
   * @returns created `{ id, title }`
   */
  async function createTask(input) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: CREATE_TASK,
        variables: { input },
      })
      return data?.createTask?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal menyimpan task.'))
    }
  }

  /**
   * Update an existing task. Same input shape as `createTask`, plus id.
   * @returns updated `{ id, title }`
   */
  async function updateTask(id, input) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: EDIT_TASK,
        variables: { editTaskId: Number(id), input },
      })
      return data?.editTask?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal memperbarui task.'))
    }
  }

  /**
   * Move a task to another status (Kanban drag & drop). Distinct from `updateTask`
   * (which edits task fields via editTask); this hits the `updateTask` status mutation.
   * @param {{ taskId, newStatusId, oldStatusId, employeeId }} params
   *   `employeeId` = the employee assigned to the task (not the logged-in user).
   * @returns updated `{ id, currentStatus }`
   */
  async function updateTaskStatus({ taskId, newStatusId, oldStatusId, employeeId }) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: UPDATE_TASK_STATUS,
        variables: {
          updateTaskId: Number(taskId),
          input: {
            newStatusId: newStatusId == null ? null : Number(newStatusId),
            oldStatusId: oldStatusId == null ? null : Number(oldStatusId),
            employeeId: employeeId == null ? null : Number(employeeId),
          },
        },
      })
      return data?.updateTask?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal memindahkan status task.'))
    }
  }

  /**
   * Project status options from `listProjectStatusDefinition`, scoped to the
   * signed-in employee's units & companies. Returns [{ id, name, ordering, isClosed }].
   * @param {{ unitIds?: number[], companyIds?: number[] }} [params]
   */
  async function fetchProjectStatusOptions({ unitIds = null, companyIds = null } = {}) {
    const { data } = await apolloClient.query({
      query: LIST_PROJECT_STATUS_OPTIONS,
      variables: {
        params: {
          pageSize: 100,
          unitIds: unitIds?.length ? unitIds.map(Number) : null,
          companyIds: companyIds?.length ? companyIds.map(Number) : null,
        },
      },
      fetchPolicy: 'network-only',
    })
    return data?.listProjectStatusDefinition?.data?.results ?? []
  }

  /**
   * Move a project to another status. Distinct from `updateProject` (which edits
   * project fields via editProject); this hits the `updateProject` status mutation
   * with an UpdateProjectInput.
   * @param {{ projectId, newStatusId, oldStatusId, employeeId }} params
   *   `employeeId` = the signed-in employee (from the auth store / `pm_profile`).
   * @returns updated `{ name }`
   */
  async function updateProjectStatus({ projectId, newStatusId, oldStatusId, employeeId }) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: UPDATE_PROJECT_STATUS,
        variables: {
          updateProjectId: Number(projectId),
          input: {
            newStatusId: newStatusId == null ? null : Number(newStatusId),
            oldStatusId: oldStatusId == null ? null : Number(oldStatusId),
            employeeId: employeeId == null ? null : Number(employeeId),
          },
        },
      })
      return data?.updateProject?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal memperbarui status project.'))
    }
  }

  /** Soft-delete a task by id (hard is always false). */
  async function deleteTask(id) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: DELETE_TASK,
        variables: { deleteTaskId: Number(id), hard: false },
      })
      return data?.deleteTask?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal menghapus task.'))
    }
  }

  /** Searchable parent-project options for the picker. Returns [{ id, name }]. */
  async function fetchParentOptions(search) {
    const { data } = await apolloClient.query({
      query: LIST_PROJECT,
      variables: { params: { page: 1, pageSize: PICKER_PAGE_SIZE, search: search || null } },
      fetchPolicy: 'network-only',
    })
    return data?.listProject?.data?.results ?? []
  }

  /** Searchable unit options for the `units[].unitId` picker. Returns [{ id, name }]. */
  async function fetchUnitOptions(search) {
    const { data } = await apolloClient.query({
      query: LIST_UNIT,
      variables: { params: { page: 1, pageSize: PICKER_PAGE_SIZE, search: search || null } },
      fetchPolicy: 'network-only',
    })
    return data?.listUnit?.data?.results ?? []
  }

  /** Searchable project-role options for the `units[].roleId` picker. Returns [{ id, name }]. */
  async function fetchRoleOptions(search) {
    const { data } = await apolloClient.query({
      query: LIST_PROJECT_ROLE,
      variables: { params: { page: 1, pageSize: PICKER_PAGE_SIZE, search: search || null } },
      fetchPolicy: 'network-only',
    })
    return data?.listProjectRole?.data?.results ?? []
  }

  /**
   * Searchable employee options. The picker expects `{ id, name }`, so `fullName`
   * is mapped to `name`. Returns [{ id, name }].
   *
   * `unitIds` scopes the list to the given units (used by the comment @-mention so
   * only employees from the signed-in user's division/units show up). Omit/empty →
   * unscoped (the assignee picker calls it with just `search`).
   * @param {string} search
   * @param {{ unitIds?: number[] }} [opts]
   */
  async function fetchEmployeeOptions(search, { unitIds = null } = {}) {
    const { data } = await apolloClient.query({
      query: LIST_EMPLOYEE,
      variables: {
        params: {
          page: 1,
          pageSize: PICKER_PAGE_SIZE,
          search: search || null,
          unitIds: unitIds?.length ? unitIds.map(Number) : null,
        },
      },
      fetchPolicy: 'network-only',
    })
    return (data?.listEmployee?.data?.results ?? []).map((e) => ({ id: e.id, name: e.fullName }))
  }

  /**
   * Assign one employee to a task.
   * @param {{ employeeId: number|string, taskId: number|string }} input
   * @returns created assignment `{ id, employee, task }`
   */
  async function createTaskAssignment({ employeeId, taskId }) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: CREATE_TASK_ASSIGNMENT,
        variables: { input: { employeeId: Number(employeeId), taskId: Number(taskId) } },
      })
      return data?.createTaskAssignment?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal menugaskan employee.'))
    }
  }

  /**
   * Add a comment to a task.
   * @param {{ comment: string, taskId: number|string, employeeId: number|string }} input
   *   `employeeId` = the signed-in employee (from the auth store / `pm_profile`).
   * @returns created comment `{ id, comment }`
   */
  async function createTaskComment({ comment, taskId, employeeId }) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: CREATE_TASK_COMMENT,
        variables: {
          input: {
            comment,
            taskId: Number(taskId),
            employeeId: employeeId == null ? null : Number(employeeId),
          },
        },
      })
      return data?.createTaskComment?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal mengirim komentar.'))
    }
  }

  /**
   * Upload one attachment file to a project OR a task (exactly one target).
   * Uses the multipart upload helper (not Apollo). Pass `projectId` for a project
   * attachment (taskId null), or `taskId` for a task attachment (projectId null).
   * `files` is a single `Upload` scalar on the backend — send one File.
   * @param {{ projectId?: number|string|null, taskId?: number|string|null, file: File }} input
   * @returns created attachment `{ id }`
   */
  async function createAttachment({ projectId = null, taskId = null, file }) {
    if (!file) throw new Error('Tidak ada file untuk diunggah.')
    try {
      const data = await graphqlUpload({
        query: CREATE_ATTACHMENT,
        variables: {
          input: {
            // The multipart map injects the File into this null slot.
            files: null,
            projectId: projectId == null ? null : Number(projectId),
            taskId: taskId == null ? null : Number(taskId),
          },
        },
        files: [file],
        filesPath: 'variables.input.files',
      })
      return data?.createProjectAttachment?.data ?? null
    } catch (err) {
      throw new Error(err?.message || 'Gagal mengunggah lampiran.')
    }
  }

  /** Remove a task assignment by its id (unassign; hard is always false). */
  async function deleteTaskAssignment(id) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: DELETE_TASK_ASSIGNMENT,
        variables: { deleteTaskAssignmentId: Number(id), hard: false },
      })
      return data?.deleteTaskAssignment?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal melepas penugasan.'))
    }
  }

  /* --- Lock / unlock (each returns { id, isLocked }) --- */

  /** Lock a project (backend cascades the lock to its tasks). */
  async function lockProject(id) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: LOCK_PROJECT,
        variables: { lockProjectId: Number(id) },
      })
      return data?.lockProject?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal mengunci project.'))
    }
  }

  /** Unlock a project (backend cascades the unlock to its tasks). */
  async function unlockProject(id) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: UNLOCK_PROJECT,
        variables: { unlockProjectId: Number(id) },
      })
      return data?.unlockProject?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal membuka kunci project.'))
    }
  }

  /** Lock a single task (does not affect the project or other tasks). */
  async function lockTask(id) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: LOCK_TASK,
        variables: { lockTaskId: Number(id) },
      })
      return data?.lockTask?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal mengunci task.'))
    }
  }

  /** Unlock a single task. */
  async function unlockTask(id) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: UNLOCK_TASK,
        variables: { unlockTaskId: Number(id) },
      })
      return data?.unlockTask?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal membuka kunci task.'))
    }
  }

  /**
   * Recalculate a project's achievement/progress (backend rolls up milestones &
   * tasks). Returns the backend's status string. Callers should refetch the
   * project afterwards to pick up the new metric/progress values.
   * @param {number|string} id
   * @returns {Promise<string|null>}
   */
  async function recalculateProject(id) {
    try {
      const { data } = await apolloClient.mutate({
        mutation: RECALCULATE_PROJECT,
        variables: { recalculateProjectId: Number(id) },
      })
      return data?.recalculateProject?.data ?? null
    } catch (err) {
      throw new Error(toMessage(err, 'Gagal menghitung ulang pencapaian project.'))
    }
  }

  /**
   * Fetch choice options for an enum group via `employeeChoices(group)`. Returns
   * string[] of the values the backend accepts on write. The field returns
   * `[{ label, value }]` where `label` is the canonical enum the mutations expect
   * (NOT the lowercase `value`, which is display-only) — so we normalize to `label`.
   * Falls back to the raw item when the API returns a plain string array.
   */
  async function fetchChoices(group) {
    const { data } = await apolloClient.query({
      query: CHOICES,
      variables: { group },
      fetchPolicy: 'cache-first',
    })
    return (data?.employeeChoices ?? []).map((c) => (c && typeof c === 'object' ? c.label : c))
  }

  return {
    projects,
    items,
    pagination,
    loading,
    saving,
    error,
    getById,
    fetchProjects,
    fetchProject,
    fetchProjectDetail,
    fetchProjectBoard,
    createProject,
    updateProject,
    syncProjectUnits,
    deleteProject,
    createMilestone,
    updateMilestone,
    deleteMilestone,
    createTask,
    updateTask,
    updateTaskStatus,
    fetchProjectStatusOptions,
    updateProjectStatus,
    deleteTask,
    fetchParentOptions,
    fetchUnitOptions,
    fetchRoleOptions,
    fetchEmployeeOptions,
    createTaskAssignment,
    deleteTaskAssignment,
    createTaskComment,
    createAttachment,
    lockProject,
    unlockProject,
    lockTask,
    unlockTask,
    recalculateProject,
    fetchChoices,
  }
})
