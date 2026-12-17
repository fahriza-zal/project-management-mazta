import { gql } from '@apollo/client/core'

/**
 * Daftar unit/divisi (untuk pemilih unit di Virtual Office).
 * Variables: { params: UnitParams } — { page, pageSize, search }. Returns { id, name, code }.
 * `code` dipakai untuk membatasi siapa yang boleh melihat seluruh unit (hanya unit
 * tertentu, mis. MRDC `MRD` & Management `MAN`).
 */
export const LIST_UNIT = gql`
  query ListUnit($params: UnitParams) {
    listUnit(params: $params) {
      data {
        results {
          id
          name
          code
        }
      }
    }
  }
`

/**
 * Roster employee suatu unit — untuk menampilkan SELURUH anggota unit (termasuk
 * yang idle/tak punya timesheet) di Virtual Office. Filter via `unitIds`.
 * Variables: { params: EmployeeParams } — { page, pageSize, unitIds }.
 */
export const LIST_UNIT_EMPLOYEES = gql`
  query ListUnitEmployees($params: EmployeeParams) {
    listEmployee(params: $params) {
      data {
        results {
          id
          fullName
          roleName
          image
          units {
            id
            name
          }
        }
      }
    }
  }
`

/**
 * Daftar status task (master) untuk menghitung progress task berbasis tahap
 * workflow: posisi `currentStatus` di antara status terurut `ordering`.
 * Returns results { id, name, ordering, isClosed }.
 */
export const LIST_TASK_STATUS_DEF = gql`
  query ListTaskStatusDefinition($params: TaskStatusDefinitionParams) {
    listTaskStatusDefinition(params: $params) {
      data {
        results {
          id
          name
          ordering
          isClosed
        }
      }
    }
  }
`

/**
 * Project date ranges for the dashboard Gantt timeline. Scoped by `unitIds`
 * (the signed-in user's units). Variables: { params: ProjectParams }.
 *
 * NOTE: unlike the paginated list operations, `getRangeProject` returns the
 * array **directly** under `data.getRangeProject` — there is no `.data` envelope.
 */
export const GET_RANGE_PROJECT = gql`
  query GetRangeProject($params: ProjectParams) {
    getRangeProject(params: $params) {
      startDate
      endDate
      expectedEndDate
      project {
        id
        name
        description
        projectCategory
        projectMode
        prefix
        fullCode
        expectedEndDate
        startDate
        endDate
        isClosed
        isLocked
        milestones {
          id
          name
          status
          tasks {
            id
            title
            assignments {
              employee {
                id
                fullName
              }
            }
            startedAt
            dueDate
            doneAt
          }
          expectedStartDate
          expectedEndDate
          actualEndDate
        }
        projectUnits {
          id
          unit {
            id
            name
          }
        }
      }
    }
  }
`

/**
 * Dashboard GraphQL subscriptions (live data over WebSocket).
 * Auth is carried on the socket connection (see `apolloClient` `connectionParams`),
 * not per-operation, so these take no token argument.
 */

/** Aggregate, org-wide dashboard metrics. Response: data.generalDashboard.{…}. */
export const GENERAL_DASHBOARD_SUBSCRIPTION = gql`
  subscription GeneralDashboard {
    generalDashboard {
      activeProjectList {
        id
        name
        projectUnits {
          id
          unit {
            id
            name
          }
        }
      }
      activeProjects
      closedProjectList {
        id
        name
        projectUnits {
          id
          unit {
            id
            name
          }
        }
      }
      closedProjects
      completedLate
      completedTasks
      completionRate
      healthScoreProject
      highRiskProjectList {
        id
        name
      }
      highRiskProjects
      idleProjectList {
        id
        name
      }
      nearDeadlineProjectList {
        id
        name
        projectUnits {
          id
          unit {
            id
            name
          }
        }
      }
      onTimeProjects
      overdueProjectList {
        id
        name
        projectUnits {
          id
          unit {
            id
            name
          }
        }
      }
      overdueTasks
      progressProject
      projectOverdue
      riskScoreProject
      totalProjects
      totalTasks
    }
  }
`

/** Time-series history of dashboard metrics. Response: data.historyDashboard.histories[]. */
export const HISTORY_DASHBOARD_SUBSCRIPTION = gql`
  subscription HistoryDashboard {
    historyDashboard {
      histories {
        totalMilestones
        completedMilestones
        totalTasks
        completedTasks
        estimatedSeconds
        actualSeconds
        progress
        overdueTasks
        completedOnTime
        completedLate
        averageCycleTime
        averageLeadTime
        totalComments
        totalAttachments
        totalStatusChanges
        velocity
        throughput
        completionRate
        activeMembers
        averageTaskPerMember
        utilization
        scheduleVariance
        efficiency
        riskScore
        healthScore
        projectAgeDays
        id
        workDate
      }
    }
  }
`

/**
 * Personal (per-employee) timesheet dashboard.
 * Response: data.sheetDashboard.{ metrics[], tree }.
 *
 * `metrics` is an array of the queried employee **plus their team** (per the
 * `tree` employee hierarchy). `metrics[].task` is a union: full `Task` (project
 * work) or a lightweight `DefaultTask` (common work) — via inline fragments.
 */
export const SHEET_DASHBOARD_SUBSCRIPTION = gql`
  subscription SheetDashboard($employeeId: Int!) {
    sheetDashboard(employeeId: $employeeId) {
      metrics {
        commonCount
        timeSpents
        projectCount
        secondSpentOnProject
        secondSpentOnCommon
        currentTask
        employee {
          id
          fullName
          image
          roleName
          units {
            id
            name
          }
        }
        task {
          ... on Task {
            createdAt
            updatedAt
            deletedAt
            id
            title
            description
            priority
            order
            taskType
            dueDate
            isClosed
            isLocked
            estimatedSeconds
            actualSeconds
            startedAt
            doneAt
            currentStatus {
              id
              name
            }
            milestone {
              id
              name
              project {
                id
                name
              }
            }
          }
          ... on DefaultTask {
            createdAt
            updatedAt
            deletedAt
            id
            title
          }
        }
      }
      tree
    }
  }
`
