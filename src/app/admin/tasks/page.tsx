import { redirect } from "next/navigation";
import { PageHeading } from "@/components/dashboard/ui";
import { ActionForm } from "@/components/dashboard/action-form";
import { PlatformTaskList } from "@/components/admin/platform-tasks";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { addPlatformTask } from "@/lib/platform/task-actions";
import { loadPlatformTasks, TASK_TITLE_MAX } from "@/lib/platform/tasks";

/** The platform team's incoming tasks: open first, each done or not. */
export default async function AdminTasksPage() {
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) redirect("/auth/continue");
  const tasks = await loadPlatformTasks();
  const open = tasks?.filter(task => !task.done).length ?? 0;
  return <>
    <PageHeading eyebrow="PLATFORMA" title="Detyrat"
      description={tasks ? `${open} të hapura nga ${tasks.length}. Shëno si të kryer kur mbaron.` : "Detyrat e ekipit që vijnë."} />
    <section className="panel section-pad platform-tasks">
      <ActionForm action={addPlatformTask} className="platform-task-add" successMessage="Detyra u shtua.">
        <input className="field" name="title" required maxLength={TASK_TITLE_MAX} placeholder="Detyrë e re…" aria-label="Detyrë e re" />
        <button className="btn btn-primary" type="submit">Shto</button>
      </ActionForm>
      {tasks === null
        ? <p role="alert" className="form-feedback-error">Detyrat nuk u ngarkuan. Rifresko faqen.</p>
        : tasks.length ? <PlatformTaskList tasks={tasks} /> : <p className="muted-copy">Nuk ka asnjë detyrë.</p>}
    </section>
  </>;
}
