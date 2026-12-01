import React, { useState, useEffect, useMemo } from 'react';
import { format, parseISO, addDays, addWeeks, subWeeks, startOfWeek, endOfWeek, startOfMonth, endOfMonth, eachDayOfInterval, isSameDay, isBefore, isAfter, isValid } from 'date-fns';
import { supabase } from '../lib/supabase';
import ProjectFinancials from './ProjectFinancials';
import ProjectPartnerAccess from './ProjectPartnerAccess';
import { parsePlannerDate as utilParsePlannerDate, normalizeDateInput as utilNormalizeDateInput, isSameDayCompat, createMemoizedDateParser } from '../lib/dateUtils';
import { Plus, FolderKanban, AlertCircle, ChevronDown, ChevronRight as ChevronRightIcon, Trash2, X, StickyNote, GripVertical, ChevronUp, ArrowDownWideNarrow, Calendar as CalendarIcon } from 'lucide-react';

interface PlannerProject {
  id: string;
  name: string;
  description: string | null;
  created_by: string;
  start_date?: string | null;
  end_date?: string | null;
}

interface PlannerCategory {
  id: string;
  project_id: string;
  name: string;
  sort_order: number;
  color_index: number;
  custom_color?: string | null;
}

interface PlannerTask {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  start_date: string;
  end_date: string;
  completed_date: string | null;
  sort_order: number;
}

interface PlannerNote {
  id: string;
  project_id: string;
  category_id: string | null;
  title: string;
  description: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface NoteComment {
  id: string;
  note_id: string;
  comment_text: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  author_name?: string;
}

// Category color palette
const CATEGORY_COLORS = [
  { bg: 'from-purple-400 to-purple-600', light: 'from-purple-50 to-purple-100', hover: 'hover:from-purple-500 hover:to-purple-700', border: 'border-purple-400' },
  { bg: 'from-blue-400 to-blue-600', light: 'from-blue-50 to-blue-100', hover: 'hover:from-blue-500 hover:to-blue-700', border: 'border-blue-400' },
  { bg: 'from-emerald-400 to-emerald-600', light: 'from-emerald-50 to-emerald-100', hover: 'hover:from-emerald-500 hover:to-emerald-700', border: 'border-emerald-400' },
  { bg: 'from-amber-400 to-amber-600', light: 'from-amber-50 to-amber-100', hover: 'hover:from-amber-500 hover:to-amber-700', border: 'border-amber-400' },
  { bg: 'from-rose-400 to-rose-600', light: 'from-rose-50 to-rose-100', hover: 'hover:from-rose-500 hover:to-rose-700', border: 'border-rose-400' },
  { bg: 'from-indigo-400 to-indigo-600', light: 'from-indigo-50 to-indigo-100', hover: 'hover:from-indigo-500 hover:to-indigo-700', border: 'border-indigo-400' },
  { bg: 'from-cyan-400 to-cyan-600', light: 'from-cyan-50 to-cyan-100', hover: 'hover:from-cyan-500 hover:to-cyan-700', border: 'border-cyan-400' },
  { bg: 'from-pink-400 to-pink-600', light: 'from-pink-50 to-pink-100', hover: 'hover:from-pink-500 hover:to-pink-700', border: 'border-pink-400' },
];

export default function PlannerPage() {
  const [projects, setProjects] = useState<PlannerProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [categories, setCategories] = useState<PlannerCategory[]>([]);
  const [tasks, setTasks] = useState<PlannerTask[]>([]);
  const [notes, setNotes] = useState<PlannerNote[]>([]);
  const [noteComments, setNoteComments] = useState<NoteComment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  // Partners (outside collaborators) get a read-only planner, but can comment on notes
  const [isPartner, setIsPartner] = useState(false);
  const [currentUser, setCurrentUser] = useState<string>('');

  // Use memoized date parser to avoid re-parsing same date strings
  const memoizedDateParser = useMemo(() => createMemoizedDateParser(), []);
  
  // Wrapper function for convenience that uses the memoized parser
  const parsePlannerDate = (value?: string | null): Date | null => {
    return memoizedDateParser(value);
  };

  // Calculate timeline from project dates AND task dates, with padding,
  // so tasks that run past the project's end (or start before it) stay reachable.
  const { viewportStart, viewportEnd } = useMemo(() => {
    const selectedProject = projects.find(p => p.id === selectedProjectId);

    let rangeStart: Date | null = null;
    let rangeEnd: Date | null = null;
    const extend = (start: Date | null, end: Date | null) => {
      if (start && isValid(start) && (!rangeStart || isBefore(start, rangeStart))) rangeStart = start;
      if (end && isValid(end) && (!rangeEnd || isAfter(end, rangeEnd))) rangeEnd = end;
    };

    const projectStart = parsePlannerDate(selectedProject?.start_date);
    const projectEnd = parsePlannerDate(selectedProject?.end_date);
    if (projectStart && projectEnd && isValid(projectStart) && isValid(projectEnd) && !isAfter(projectStart, projectEnd)) {
      extend(projectStart, projectEnd);
    }

    tasks.forEach(task => {
      extend(parsePlannerDate(task.start_date), parsePlannerDate(task.end_date));
    });

    if (rangeStart && rangeEnd && !isAfter(rangeStart, rangeEnd)) {
      return {
        viewportStart: subWeeks(startOfWeek(rangeStart), 1),
        viewportEnd: addWeeks(endOfWeek(rangeEnd), 1)
      };
    }

    // Fallback: show current month if no usable dates
    const today = new Date();
    return {
      viewportStart: startOfMonth(today),
      viewportEnd: endOfMonth(today)
    };
  }, [selectedProjectId, projects, tasks]);

  // Modal states
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [showEditCategoryModal, setShowEditCategoryModal] = useState(false);
  const [editingCategory, setEditingCategory] = useState<PlannerCategory | null>(null);
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [showTaskDetailModal, setShowTaskDetailModal] = useState(false);
  const [selectedTask, setSelectedTask] = useState<PlannerTask | null>(null);
  const [editingProjectDates, setEditingProjectDates] = useState(false);
  const [projectDateDraft, setProjectDateDraft] = useState({ start_date: '', end_date: '' });
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [showNoteDetailModal, setShowNoteDetailModal] = useState(false);
  const [selectedNote, setSelectedNote] = useState<PlannerNote | null>(null);
  const [showPromoteNoteModal, setShowPromoteNoteModal] = useState(false);
  const [promotingNote, setPromotingNote] = useState<PlannerNote | null>(null);
  const [commentText, setCommentText] = useState('');

  // Category collapse states
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const [hasInitializedCollapse, setHasInitializedCollapse] = useState(false);

  // Bulk selection states
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [showBulkTaskActions, setShowBulkTaskActions] = useState(false);
  const [showBulkNoteActions, setShowBulkNoteActions] = useState(false);

  // Form states
  const [projectForm, setProjectForm] = useState({ name: '', description: '' });
  const [categoryForm, setCategoryForm] = useState({ name: '', color_index: 0, custom_color: '' });
  const [taskForm, setTaskForm] = useState({
    name: '',
    description: '',
    start_date: format(new Date(), 'yyyy-MM-dd'),
    end_date: format(addDays(new Date(), 7), 'yyyy-MM-dd'),
    category_id: ''
  });
  const [noteForm, setNoteForm] = useState({ title: '', description: '', category_id: '' });
  const [promoteForm, setPromoteForm] = useState({
    start_date: format(new Date(), 'yyyy-MM-dd'),
    end_date: format(addDays(new Date(), 7), 'yyyy-MM-dd')
  });

  useEffect(() => {
    const initPage = async () => {
      await checkAdminStatus();
      await fetchProjects();
      setIsLoading(false);
    };
    initPage();
  }, []);

  useEffect(() => {
    if (selectedProjectId) {
      fetchCategories();
      fetchNotes();
    }
  }, [selectedProjectId]);

  useEffect(() => {
    fetchTasks();
  }, [categories]);

  const checkAdminStatus = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      setCurrentUser(user.id);
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .single();
      setIsAdmin(profile?.role === 'admin');
      setIsPartner(profile?.role === 'partner');
    }
  };

  const fetchProjects = async () => {
    const { data, error } = await supabase
      .from('planner_projects')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching projects:', error);
      return;
    }

    const normalized = (data || []).map((project) => ({
      ...project,
      start_date: utilNormalizeDateInput(project.start_date),
      end_date: utilNormalizeDateInput(project.end_date)
    }));
    setProjects(normalized);
    if (normalized.length > 0 && !selectedProjectId) {
      setSelectedProjectId(normalized[0].id);
    }
  };

  const fetchCategories = async () => {
    const { data, error } = await supabase
      .from('planner_categories')
      .select('*')
      .eq('project_id', selectedProjectId)
      .order('sort_order', { ascending: true });

    if (error) {
      console.error('Error fetching categories:', error);
      return;
    }

    setCategories(data || []);
    
    // Collapse all categories on initial load
    if (!hasInitializedCollapse && data && data.length > 0) {
      const allCategoryIds = new Set(data.map(cat => cat.id));
      setCollapsedCategories(allCategoryIds);
      setHasInitializedCollapse(true);
    }
  };

  const fetchTasks = async () => {
    const categoryIds = categories.map(c => c.id);
    if (categoryIds.length === 0) {
      setTasks([]);
      return;
    }

    const { data, error } = await supabase
      .from('planner_tasks')
      .select('*')
      .in('category_id', categoryIds)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Error fetching tasks:', error);
      return;
    }

    const normalized = (data || []).map((task) => ({
      ...task,
      start_date: utilNormalizeDateInput(task.start_date),
      end_date: utilNormalizeDateInput(task.end_date)
    }));
    setTasks(normalized);
  };

  const fetchNotes = async () => {
    if (!selectedProjectId) {
      setNotes([]);
      return;
    }

    const { data, error } = await supabase
      .from('planner_notes')
      .select('*')
      .eq('project_id', selectedProjectId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching notes:', error);
      return;
    }

    setNotes(data || []);
  };

  const createProject = async () => {
    if (!projectForm.name.trim()) return;

    const { error } = await supabase
      .from('planner_projects')
      .insert([{
        name: projectForm.name,
        description: projectForm.description || null,
        created_by: currentUser,
        updated_by: currentUser
      }]);

    if (error) {
      console.error('Error creating project:', error);
      return;
    }

    setProjectForm({ name: '', description: '' });
    setShowProjectModal(false);
    await fetchProjects();
  };

  const updateProjectDates = async (projectId: string, startDate: string | null, endDate: string | null) => {
    const { error } = await supabase
      .from('planner_projects')
      .update({
        start_date: startDate,
        end_date: endDate
      })
      .eq('id', projectId);

    if (error) {
      console.error('Error updating project dates:', error);
      alert(`Failed to update project dates: ${error.message}`);
      return;
    }

    await fetchProjects();
    setEditingProjectDates(false);
  };

  const createCategory = async () => {
    if (!categoryForm.name.trim() || !selectedProjectId) return;

    const { error } = await supabase
      .from('planner_categories')
      .insert([{
        project_id: selectedProjectId,
        name: categoryForm.name,
        sort_order: categories.length,
        color_index: categoryForm.color_index,
        custom_color: categoryForm.custom_color || null,
        created_by: currentUser,
        updated_by: currentUser
      }]);

    if (error) {
      console.error('Error creating category:', error);
      alert(`Failed to create category: ${error.message}`);
      return;
    }

    setCategoryForm({ name: '', color_index: 0, custom_color: '' });
    setShowCategoryModal(false);
    await fetchCategories();
  };

  const updateCategory = async () => {
    if (!editingCategory) return;

    const { error } = await supabase
      .from('planner_categories')
      .update({
        name: editingCategory.name,
        color_index: editingCategory.color_index,
        custom_color: editingCategory.custom_color || null,
        updated_by: currentUser
      })
      .eq('id', editingCategory.id);

    if (error) {
      console.error('Error updating category:', error);
      alert(`Failed to update category: ${error.message}`);
      return;
    }

    setEditingCategory(null);
    setShowEditCategoryModal(false);
    await fetchCategories();
  };

  // New tasks go to the bottom of their category
  const nextSortOrder = (categoryId: string) => {
    const orders = tasks.filter(t => t.category_id === categoryId).map(t => t.sort_order ?? 0);
    return orders.length ? Math.max(...orders) + 1 : 0;
  };

  const createTask = async () => {
    if (!taskForm.name.trim() || !taskForm.category_id) return;

    const { error } = await supabase
      .from('planner_tasks')
      .insert([{
        category_id: taskForm.category_id,
        name: taskForm.name,
        description: taskForm.description || null,
        start_date: taskForm.start_date,
        end_date: taskForm.end_date,
        sort_order: nextSortOrder(taskForm.category_id),
        created_by: currentUser,
        updated_by: currentUser
      }]);

    if (error) {
      console.error('Error creating task:', error);
      return;
    }

    setTaskForm({
      name: '',
      description: '',
      start_date: format(new Date(), 'yyyy-MM-dd'),
      end_date: format(addDays(new Date(), 7), 'yyyy-MM-dd'),
      category_id: ''
    });
    setShowTaskModal(false);
    await fetchTasks();
  };

  const completeTask = async (taskId: string, isCompleted: boolean) => {
    const { error } = await supabase
      .from('planner_tasks')
      .update({
        completed_date: isCompleted ? format(new Date(), 'yyyy-MM-dd') : null,
        updated_by: currentUser
      })
      .eq('id', taskId);

    if (error) {
      console.error('Error updating task:', error);
      return;
    }

    await fetchTasks();
  };

  const deleteTask = async (taskId: string) => {
    if (!confirm('Are you sure you want to delete this task?')) return;

    const { error } = await supabase
      .from('planner_tasks')
      .delete()
      .eq('id', taskId);

    if (error) {
      console.error('Error deleting task:', error);
      return;
    }

    await fetchTasks();
    if (selectedTask && selectedTask.id === taskId) {
      setShowTaskDetailModal(false);
      setSelectedTask(null);
    }
  };

  const updateTask = async (taskId: string, updates: Partial<PlannerTask>) => {
    const { error } = await supabase
      .from('planner_tasks')
      .update({
        ...updates,
        updated_by: currentUser
      })
      .eq('id', taskId);

    if (error) {
      console.error('Error updating task:', error);
      return;
    }

    await fetchTasks();
  };

  const createNote = async () => {
    if (!noteForm.title.trim() || !selectedProjectId) return;

    const { error } = await supabase
      .from('planner_notes')
      .insert([{
        project_id: selectedProjectId,
        category_id: noteForm.category_id || null,
        title: noteForm.title,
        description: noteForm.description || null,
        created_by: currentUser,
        updated_by: currentUser
      }]);

    if (error) {
      console.error('Error creating note:', error);
      return;
    }

    setNoteForm({ title: '', description: '', category_id: '' });
    setShowNoteModal(false);
    await fetchNotes();
  };

  const deleteNote = async (noteId: string) => {
    if (!confirm('Are you sure you want to delete this note?')) return;

    const { error } = await supabase
      .from('planner_notes')
      .delete()
      .eq('id', noteId);

    if (error) {
      console.error('Error deleting note:', error);
      return;
    }

    await fetchNotes();
    if (selectedNote && selectedNote.id === noteId) {
      setShowNoteDetailModal(false);
      setSelectedNote(null);
    }
  };

  const updateNote = async () => {
    if (!selectedNote) return;

    const { error } = await supabase
      .from('planner_notes')
      .update({
        title: selectedNote.title,
        description: selectedNote.description,
        category_id: selectedNote.category_id || null,
        updated_by: currentUser,
        updated_at: new Date().toISOString()
      })
      .eq('id', selectedNote.id);

    if (error) {
      console.error('Error updating note:', error);
      alert(`Failed to update note: ${error.message}`);
      return;
    }

    await fetchNotes();
  };

  const fetchNoteComments = async (noteId: string) => {
    const { data, error } = await supabase
      .from('planner_note_comments')
      .select('*')
      .eq('note_id', noteId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching note comments:', error);
      return;
    }

    // Names come from a names-only lookup so partners never read full profiles
    const authorIds = Array.from(new Set((data || []).map((c: NoteComment) => c.created_by).filter(Boolean)));
    const names = new Map<string, string>();
    if (authorIds.length > 0) {
      const { data: nameRows, error: nameError } = await supabase.rpc('get_profile_names', { p_ids: authorIds });
      if (nameError) console.error('Error fetching comment authors:', nameError);
      (nameRows || []).forEach((r: { id: string; full_name: string | null }) => names.set(r.id, r.full_name || 'Unknown'));
    }

    const commentsWithAuthor = (data || []).map((comment: NoteComment) => ({
      ...comment,
      author_name: names.get(comment.created_by) || 'Unknown'
    }));

    setNoteComments(commentsWithAuthor);
  };

  const addComment = async () => {
    if (!selectedNote || !commentText.trim()) return;

    const { error } = await supabase
      .from('planner_note_comments')
      .insert([{
        note_id: selectedNote.id,
        comment_text: commentText,
        created_by: currentUser
      }]);

    if (error) {
      console.error('Error adding comment:', error);
      return;
    }

    setCommentText('');
    await fetchNoteComments(selectedNote.id);
  };

  const openNoteDetail = (note: PlannerNote) => {
    setSelectedNote(note);
    setShowNoteDetailModal(true);
    fetchNoteComments(note.id);
  };

  const promoteNoteToTask = async () => {
    if (!promotingNote || !promoteForm.start_date || !promoteForm.end_date) return;
    if (!promotingNote.category_id) {
      alert('Note must have a category to be added to gantt chart');
      return;
    }

    // Create task
    const { error: taskError } = await supabase
      .from('planner_tasks')
      .insert([{
        category_id: promotingNote.category_id,
        name: promotingNote.title,
        description: promotingNote.description || null,
        start_date: promoteForm.start_date,
        end_date: promoteForm.end_date,
        sort_order: nextSortOrder(promotingNote.category_id),
        created_by: currentUser,
        updated_by: currentUser
      }]);

    if (taskError) {
      console.error('Error creating task from note:', taskError);
      alert(`Failed to create task: ${taskError.message}`);
      return;
    }

    // Delete note
    const { error: deleteError } = await supabase
      .from('planner_notes')
      .delete()
      .eq('id', promotingNote.id);

    if (deleteError) {
      console.error('Error deleting note:', deleteError);
    }

    setPromotingNote(null);
    setShowPromoteNoteModal(false);
    setPromoteForm({
      start_date: format(new Date(), 'yyyy-MM-dd'),
      end_date: format(addDays(new Date(), 7), 'yyyy-MM-dd')
    });
    await fetchNotes();
    await fetchTasks();
  };

  const toggleCategoryCollapse = (categoryId: string) => {
    const newCollapsed = new Set(collapsedCategories);
    if (newCollapsed.has(categoryId)) {
      newCollapsed.delete(categoryId);
    } else {
      newCollapsed.add(categoryId);
    }
    setCollapsedCategories(newCollapsed);
  };

  const [draggedCategoryIndex, setDraggedCategoryIndex] = useState<number | null>(null);

  const handleDragStart = (index: number) => {
    setDraggedCategoryIndex(index);
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
  };

  const handleDrop = async (e: React.DragEvent, dropIndex: number) => {
    e.preventDefault();
    if (draggedCategoryIndex === null || draggedCategoryIndex === dropIndex) {
      setDraggedCategoryIndex(null);
      return;
    }

    const newCategories = [...categories];
    const [draggedCategory] = newCategories.splice(draggedCategoryIndex, 1);
    newCategories.splice(dropIndex, 0, draggedCategory);

    // Update sort_order in database
    await updateCategorySortOrder(newCategories);
    setCategories(newCategories);
    setDraggedCategoryIndex(null);
  };

  const updateCategorySortOrder = async (orderedCategories: PlannerCategory[]) => {
    const updates = orderedCategories.map((cat, index) => ({
      id: cat.id,
      sort_order: index
    }));

    for (const update of updates) {
      await supabase
        .from('planner_categories')
        .update({ sort_order: update.sort_order })
        .eq('id', update.id);
    }
  };

  // ---- Task reordering (drag within/between categories, or up/down buttons) ----
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [taskDropTarget, setTaskDropTarget] = useState<{ categoryId: string; index: number } | null>(null);

  // Place a task at `targetIndex` within `targetCategoryId`, renumber, and save.
  const moveTask = async (taskId: string, targetCategoryId: string, targetIndex: number) => {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return;

    const sourceCategoryId = task.category_id;
    const targetList = tasks.filter(t => t.category_id === targetCategoryId && t.id !== taskId);
    const clampedIndex = Math.max(0, Math.min(targetIndex, targetList.length));
    const movedTask = { ...task, category_id: targetCategoryId };
    targetList.splice(clampedIndex, 0, movedTask);

    const changed = new Map<string, { sort_order: number; category_id: string }>();
    targetList.forEach((t, idx) => {
      const original = tasks.find(o => o.id === t.id)!;
      if (original.sort_order !== idx || original.category_id !== targetCategoryId) {
        changed.set(t.id, { sort_order: idx, category_id: targetCategoryId });
      }
    });
    if (sourceCategoryId !== targetCategoryId) {
      tasks
        .filter(t => t.category_id === sourceCategoryId && t.id !== taskId)
        .forEach((t, idx) => {
          if (t.sort_order !== idx) changed.set(t.id, { sort_order: idx, category_id: sourceCategoryId });
        });
    }
    if (changed.size === 0) return;

    // Optimistic update so the list and timeline move immediately
    const previousTasks = tasks;
    setTasks(prev =>
      prev
        .map(t => (changed.has(t.id) ? { ...t, ...changed.get(t.id)! } : t))
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    );

    const results = await Promise.all(
      Array.from(changed.entries()).map(([id, update]) =>
        supabase.from('planner_tasks').update({ ...update, updated_by: currentUser }).eq('id', id)
      )
    );
    const failed = results.find(r => r.error);
    if (failed) {
      console.error('Error reordering tasks:', failed.error);
      setTasks(previousTasks);
      alert('Could not save the new task order. Please try again.');
    }
  };

  const handleTaskDragStart = (e: React.DragEvent, taskId: string) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', taskId);
    setDraggedTaskId(taskId);
  };

  const handleTaskDragOver = (e: React.DragEvent, categoryId: string, index: number) => {
    if (!draggedTaskId) return;
    e.preventDefault();
    e.stopPropagation();
    // Drop above or below the hovered row depending on cursor position
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const dropIndex = e.clientY > rect.top + rect.height / 2 ? index + 1 : index;
    if (!taskDropTarget || taskDropTarget.categoryId !== categoryId || taskDropTarget.index !== dropIndex) {
      setTaskDropTarget({ categoryId, index: dropIndex });
    }
  };

  const handleTaskDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const taskId = draggedTaskId;
    const target = taskDropTarget;
    setDraggedTaskId(null);
    setTaskDropTarget(null);
    if (!taskId || !target) return;

    const task = tasks.find(t => t.id === taskId);
    if (!task) return;
    let index = target.index;
    // Removing the task from its own list shifts later positions up by one
    if (task.category_id === target.categoryId) {
      const currentIndex = tasks.filter(t => t.category_id === target.categoryId).findIndex(t => t.id === taskId);
      if (currentIndex !== -1 && currentIndex < index) index -= 1;
    }
    await moveTask(taskId, target.categoryId, index);
  };

  const handleTaskDragEnd = () => {
    setDraggedTaskId(null);
    setTaskDropTarget(null);
  };

  // Auto sort: order a category's tasks by start date, then end date, then name,
  // so the timeline bars cascade cleanly. Saved like a manual reorder.
  const autoSortCategory = async (categoryId: string) => {
    const time = (value: string) => parsePlannerDate(value)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const sorted = tasks
      .filter(t => t.category_id === categoryId)
      .sort((a, b) =>
        time(a.start_date) - time(b.start_date) ||
        time(a.end_date) - time(b.end_date) ||
        a.name.localeCompare(b.name)
      );

    const changed = sorted
      .map((t, idx) => ({ id: t.id, sort_order: idx, previous: t.sort_order }))
      .filter(u => u.previous !== u.sort_order);
    if (changed.length === 0) return;

    const previousTasks = tasks;
    const orderById = new Map(sorted.map((t, idx) => [t.id, idx]));
    setTasks(prev =>
      prev
        .map(t => (orderById.has(t.id) ? { ...t, sort_order: orderById.get(t.id)! } : t))
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    );

    const results = await Promise.all(
      changed.map(u =>
        supabase.from('planner_tasks').update({ sort_order: u.sort_order, updated_by: currentUser }).eq('id', u.id)
      )
    );
    const failed = results.find(r => r.error);
    if (failed) {
      console.error('Error auto-sorting tasks:', failed.error);
      setTasks(previousTasks);
      alert('Could not save the sorted order. Please try again.');
    }
  };

  const nudgeTask = (task: PlannerTask, direction: -1 | 1) => {
    const list = tasks.filter(t => t.category_id === task.category_id);
    const currentIndex = list.findIndex(t => t.id === task.id);
    const newIndex = currentIndex + direction;
    if (newIndex < 0 || newIndex >= list.length) return;
    moveTask(task.id, task.category_id, newIndex);
  };

  const openTaskDetail = (task: PlannerTask) => {
    setSelectedTask(task);
    setShowTaskDetailModal(true);
  };

  const getCategoryColor = (categoryId: string) => {
    const category = categories.find(c => c.id === categoryId);
    if (!category) return { ...CATEGORY_COLORS[0], isCustom: false as const, customColor: null as string | null };
    
    if (category.custom_color) {
      return {
        ...CATEGORY_COLORS[0],
        isCustom: true as const,
        customColor: category.custom_color
      };
    }
    
    const colorIndex = category.color_index ?? 0;
    return { ...CATEGORY_COLORS[colorIndex % CATEGORY_COLORS.length], isCustom: false as const, customColor: null as string | null };
  };

  // Generate viewport days
  const viewportDays = useMemo(() => {
    if (!viewportStart || !viewportEnd || !isValid(viewportStart) || !isValid(viewportEnd)) {
      console.error('Safari Debug - Invalid viewport dates:', { viewportStart, viewportEnd });
      return [];
    }
    
    try {
      const days = eachDayOfInterval({ start: viewportStart, end: viewportEnd });
      console.log('Safari Debug - Generated viewport days:', days.length);
      return days;
    } catch (error) {
      console.error('Safari Debug - Error generating viewport days:', error);
      return [];
    }
  }, [viewportStart, viewportEnd]);

  // Calculate today's position for indicator line (use Safari-compatible comparison)
  const todayIndex = viewportDays.findIndex(d => isSameDayCompat(d, new Date()));
  const todayPositionPx = todayIndex !== -1 ? todayIndex * 70 : null;

  const getTaskPosition = (task: PlannerTask) => {
    const taskStart = parsePlannerDate(task.start_date);
    const taskEnd = parsePlannerDate(task.end_date);
    if (!taskStart || !taskEnd) return null;
    
    const startIndex = viewportDays.findIndex(d => isSameDayCompat(d, taskStart));
    const endIndex = viewportDays.findIndex(d => isSameDayCompat(d, taskEnd));

    if (startIndex === -1 || endIndex === -1) {
      // Task is partially or fully outside viewport
      const beforeViewport = isBefore(taskEnd, viewportStart);
      const afterViewport = isBefore(viewportEnd, taskStart);
      
      if (beforeViewport || afterViewport) return null;

      // Partially visible
      return {
        startIndex: Math.max(0, startIndex === -1 ? 0 : startIndex),
        endIndex: Math.min(viewportDays.length - 1, endIndex === -1 ? viewportDays.length - 1 : endIndex),
        partial: true
      };
    }

    return {
      startIndex: Math.max(0, startIndex),
      endIndex: Math.min(viewportDays.length - 1, endIndex),
      partial: false
    };
  };

  const isTaskOverdue = (task: PlannerTask) => {
    if (task.completed_date) return false;
    const taskEnd = parsePlannerDate(task.end_date);
    if (!taskEnd) return false;
    return isBefore(taskEnd, new Date());
  };

  const groupedTasks = useMemo(() => {
    return categories.map(category => ({
      category,
      tasks: tasks.filter(t => t.category_id === category.id),
      isCollapsed: collapsedCategories.has(category.id)
    }));
  }, [categories, tasks, collapsedCategories]);

  if (isLoading) {
    return <div className="flex items-center justify-center h-full">Loading...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Header and Controls */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="flex items-center text-2xl font-bold text-gray-900">
            <FolderKanban className="mr-2" size={28} />
            Project Planner
          </h1>
          {isAdmin && (
            <button
              onClick={() => setShowProjectModal(true)}
              className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            >
              <Plus size={16} className="mr-2" />
              New Project
            </button>
          )}
        </div>

        {projects.length > 0 && (
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Select Project</label>
            <div className="relative">
              <FolderKanban className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="w-full pl-10 pr-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 appearance-none"
              >
                {projects.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
            </div>
          </div>
        )}

        {/* Project Dates */}
        {selectedProjectId && (() => {
          const selectedProject = projects.find(p => p.id === selectedProjectId);
          if (!selectedProject) return null;

          return (
            <div className="bg-gradient-to-br from-blue-50 to-indigo-50 rounded-lg p-3 border border-blue-200">
              <div className="flex items-center justify-between mb-1.5">
                <h3 className="text-xs font-semibold text-gray-700">Project Timeline</h3>
                {isAdmin && !editingProjectDates && (
                  <button
                    onClick={() => {
                      setProjectDateDraft({
                        start_date: utilNormalizeDateInput(selectedProject.start_date),
                        end_date: utilNormalizeDateInput(selectedProject.end_date)
                      });
                      setEditingProjectDates(true);
                    }}
                    className="text-[10px] text-blue-600 hover:text-blue-800"
                  >
                    Edit
                  </button>
                )}
              </div>
              
              {editingProjectDates ? (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Start Date</label>
                    <input
                      type="date"
                      value={projectDateDraft.start_date}
                      onChange={(e) => setProjectDateDraft({ ...projectDateDraft, start_date: e.target.value })}
                      className="w-full px-2 py-1 border rounded text-xs focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-gray-600 mb-0.5">End Date</label>
                    <input
                      type="date"
                      value={projectDateDraft.end_date}
                      onChange={(e) => setProjectDateDraft({ ...projectDateDraft, end_date: e.target.value })}
                      className="w-full px-2 py-1 border rounded text-xs focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div className="col-span-2 flex gap-2">
                    <button
                      onClick={() => updateProjectDates(
                        selectedProject.id,
                        projectDateDraft.start_date || null,
                        projectDateDraft.end_date || null
                      )}
                      className="flex-1 px-2 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 text-xs"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setEditingProjectDates(false)}
                      className="flex-1 px-2 py-1 bg-gray-200 text-gray-800 rounded hover:bg-gray-300 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between">
                  <div className="flex gap-4 text-xs">
                    <div>
                      <span className="text-[10px] text-gray-600">Start:</span>
                      <span className="ml-1 font-medium text-gray-900">
                        {parsePlannerDate(selectedProject.start_date) ? format(parsePlannerDate(selectedProject.start_date) as Date, 'MMM d, yyyy') : 'Not set'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-600">End:</span>
                      <span className="ml-1 font-medium text-gray-900">
                        {parsePlannerDate(selectedProject.end_date) ? format(parsePlannerDate(selectedProject.end_date) as Date, 'MMM d, yyyy') : 'Not set'}
                      </span>
                    </div>
                  </div>
                  {isAdmin && (
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => setShowCategoryModal(true)}
                        className="flex items-center px-2 py-1 bg-green-600 text-white rounded hover:bg-green-700 text-[10px]"
                      >
                        <Plus size={12} className="mr-1" />
                        Category
                      </button>
                      <button
                        onClick={() => setShowTaskModal(true)}
                        disabled={categories.length === 0}
                        className="flex items-center px-2 py-1 bg-purple-600 text-white rounded hover:bg-purple-700 disabled:opacity-50 text-[10px]"
                      >
                        <Plus size={12} className="mr-1" />
                        Task
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* Project Costs (admins only) */}
        {selectedProjectId && (isAdmin || isPartner) && (
          <ProjectFinancials projectId={selectedProjectId} currentUser={currentUser} canManage={isAdmin} />
        )}

        {/* Partner Access (admins only) */}
        {selectedProjectId && isAdmin && (
          <ProjectPartnerAccess projectId={selectedProjectId} currentUser={currentUser} />
        )}
      </div>

      {/* Bulk Task Actions */}
      {showBulkTaskActions && isAdmin && (
        <div className="fixed bottom-6 left-1/2 transform -translate-x-1/2 bg-surface rounded-lg shadow-2xl p-4 flex gap-3 z-50 border-2 border-blue-500">
          <span className="text-sm font-medium text-gray-700 flex items-center">
            {selectedTaskIds.size} task{selectedTaskIds.size !== 1 ? 's' : ''} selected
          </span>
          <button
            onClick={async () => {
              for (const taskId of selectedTaskIds) {
                await completeTask(taskId, true);
              }
              setSelectedTaskIds(new Set());
              setShowBulkTaskActions(false);
            }}
            className="px-3 py-1.5 bg-green-600 text-white rounded hover:bg-green-700 text-sm"
          >
            Mark Complete
          </button>
          <select
            onChange={async (e) => {
              if (e.target.value) {
                for (const taskId of selectedTaskIds) {
                  await updateTask(taskId, { category_id: e.target.value });
                }
                setSelectedTaskIds(new Set());
                setShowBulkTaskActions(false);
              }
            }}
            className="px-3 py-1.5 border rounded text-sm"
          >
            <option value="">Move to Category...</option>
            {categories.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <button
            onClick={async () => {
              if (confirm(`Delete ${selectedTaskIds.size} task(s)?`)) {
                for (const taskId of selectedTaskIds) {
                  await deleteTask(taskId);
                }
                setSelectedTaskIds(new Set());
                setShowBulkTaskActions(false);
              }
            }}
            className="px-3 py-1.5 bg-red-600 text-white rounded hover:bg-red-700 text-sm"
          >
            Delete
          </button>
          <button
            onClick={() => {
              setSelectedTaskIds(new Set());
              setShowBulkTaskActions(false);
            }}
            className="px-3 py-1.5 bg-gray-200 text-gray-800 rounded hover:bg-gray-300 text-sm"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Gantt Chart */}
      {selectedProjectId && (
        <div className="bg-gradient-to-br from-gray-50 to-surface rounded-2xl shadow-2xl overflow-hidden">
          <div className="flex h-full">
            {/* Left Column - Frozen */}
            <div className="w-72 flex-shrink-0 bg-surface/50 backdrop-blur-sm border-r border-gray-200/50 flex flex-col">
              {/* Header */}
              <div className="sticky top-0 bg-surface/90 backdrop-blur-md p-4 font-bold text-base text-gray-900 flex items-center justify-between z-10" style={{ height: '68px' }}>
                <div className="flex items-center gap-3">
                  {isAdmin && (
                    <input
                      type="checkbox"
                      checked={tasks.length > 0 && selectedTaskIds.size === tasks.length}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedTaskIds(new Set(tasks.map(t => t.id)));
                          setShowBulkTaskActions(true);
                        } else {
                          setSelectedTaskIds(new Set());
                          setShowBulkTaskActions(false);
                        }
                      }}
                      className="w-4 h-4 rounded"
                    />
                  )}
                  <span>Tasks</span>
                </div>
                {showBulkTaskActions && (
                  <span className="text-sm text-blue-600">{selectedTaskIds.size} selected</span>
                )}
              </div>
              {/* Content */}
              <div className="overflow-y-auto flex-1">
                  {groupedTasks.map((group, groupIdx) => (
                    <div key={groupIdx}>
                      {/* Category Header */}
                      <div 
                        draggable={isAdmin}
                        onDragStart={() => handleDragStart(groupIdx)}
                        onDragOver={(e) => {
                          if (draggedTaskId) {
                            e.preventDefault();
                            setTaskDropTarget({ categoryId: group.category.id, index: group.tasks.filter(t => t.id !== draggedTaskId).length });
                            return;
                          }
                          handleDragOver(e, groupIdx);
                        }}
                        onDrop={(e) => (draggedTaskId ? handleTaskDrop(e) : handleDrop(e, groupIdx))}
                        className={`bg-gradient-to-r ${getCategoryColor(group.category.id).light} h-12 px-4 font-bold text-sm text-gray-800 flex items-center cursor-pointer transition-all duration-200 hover:shadow-md ${getCategoryColor(group.category.id).border} border-l-4 ${isAdmin ? 'cursor-move' : ''} ${draggedCategoryIndex === groupIdx ? 'opacity-50' : ''}`}
                        onClick={(e) => {
                          if (isAdmin && (e.ctrlKey || e.metaKey)) {
                            setEditingCategory(group.category);
                            setShowEditCategoryModal(true);
                          } else {
                            toggleCategoryCollapse(group.category.id);
                          }
                        }}
                      >
                        {group.isCollapsed ? (
                          <ChevronRightIcon size={16} className="mr-2" />
                        ) : (
                          <ChevronDown size={16} className="mr-2" />
                        )}
                        <span className="truncate">{group.category.name}</span>
                        <span className="ml-2 text-xs text-gray-500">({group.tasks.length})</span>
                        {isAdmin && group.tasks.length > 1 && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              autoSortCategory(group.category.id);
                            }}
                            className="ml-auto p-1 rounded text-gray-500 hover:text-gray-800 hover:bg-surface/70 transition-colors"
                            title="Auto sort by start date"
                          >
                            <ArrowDownWideNarrow size={14} />
                          </button>
                        )}
                      </div>

                      {/* Tasks in Category */}
                      {!group.isCollapsed && group.tasks.map((task, taskIdx) => {
                        const isOverdue = isTaskOverdue(task);
                        const isCompleted = task.completed_date !== null;

                        return (
                          <div
                            key={task.id}
                            draggable={isAdmin}
                            onDragStart={(e) => handleTaskDragStart(e, task.id)}
                            onDragOver={(e) => handleTaskDragOver(e, group.category.id, taskIdx)}
                            onDrop={handleTaskDrop}
                            onDragEnd={handleTaskDragEnd}
                            className={`relative px-4 h-14 flex items-center gap-3 text-sm hover:bg-surface/60 group transition-all duration-150 bg-gradient-to-r ${getCategoryColor(group.category.id).light} bg-opacity-30 ${draggedTaskId === task.id ? 'opacity-40' : ''}`}
                          >
                            {/* Drop indicator line */}
                            {taskDropTarget && draggedTaskId && taskDropTarget.categoryId === group.category.id && (
                              <>
                                {taskDropTarget.index === taskIdx && (
                                  <div className="absolute left-2 right-2 top-0 h-0.5 bg-blue-500 rounded-full pointer-events-none" />
                                )}
                                {taskIdx === group.tasks.length - 1 && taskDropTarget.index === group.tasks.length && (
                                  <div className="absolute left-2 right-2 bottom-0 h-0.5 bg-blue-500 rounded-full pointer-events-none" />
                                )}
                              </>
                            )}
                            {isAdmin && (
                              <span className="cursor-grab active:cursor-grabbing text-gray-400 hover:text-gray-600 flex-shrink-0 -ml-2" title="Drag to reorder">
                                <GripVertical size={14} />
                              </span>
                            )}
                            {isAdmin && (
                              <input
                                type="checkbox"
                                checked={selectedTaskIds.has(task.id)}
                                onChange={(e) => {
                                  const newSelected = new Set(selectedTaskIds);
                                  if (e.target.checked) {
                                    newSelected.add(task.id);
                                  } else {
                                    newSelected.delete(task.id);
                                  }
                                  setSelectedTaskIds(newSelected);
                                  setShowBulkTaskActions(newSelected.size > 0);
                                }}
                                className="w-4 h-4 rounded flex-shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              />
                            )}
                            <div 
                              className="flex-1 min-w-0 cursor-pointer"
                              onClick={() => openTaskDetail(task)}
                            >
                              <div className={`font-medium truncate ${isCompleted ? 'line-through text-gray-500' : ''}`}>
                                {task.name}
                              </div>
                              {isOverdue && (
                                <div className="text-xs text-red-600 font-semibold flex items-center gap-1 mt-1">
                                  <AlertCircle size={12} />
                                  OVERDUE
                                </div>
                              )}
                            </div>
                            {isAdmin && (
                              <div className="flex flex-col flex-shrink-0 opacity-60 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                <button
                                  onClick={(e) => { e.stopPropagation(); nudgeTask(task, -1); }}
                                  disabled={taskIdx === 0}
                                  className="p-0.5 hover:bg-surface rounded text-gray-600 disabled:opacity-30 disabled:cursor-default"
                                  title="Move up"
                                >
                                  <ChevronUp size={14} />
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); nudgeTask(task, 1); }}
                                  disabled={taskIdx === group.tasks.length - 1}
                                  className="p-0.5 hover:bg-surface rounded text-gray-600 disabled:opacity-30 disabled:cursor-default"
                                  title="Move down"
                                >
                                  <ChevronDown size={14} />
                                </button>
                              </div>
                            )}
                            {isAdmin && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteTask(task.id);
                                }}
                                className="opacity-0 group-hover:opacity-100 p-1 hover:bg-red-100 rounded text-red-600 transition-opacity"
                                title="Delete task"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>

              {/* Right Column - Scrollable Timeline */}
              <div className="flex-1 overflow-x-auto flex flex-col bg-gradient-to-br from-surface to-gray-50/30">
                {/* Headers */}
                <div className="sticky top-0 z-10 bg-surface/95 backdrop-blur-md" style={{ height: '68px' }}>
                  <div className="flex-1 flex flex-col shadow-sm h-full">
                    {/* Day row with month labels */}
                    <div className="flex items-center border-b border-gray-200 h-full">
                      {viewportDays.map((day, dayIdx) => {
                        try {
                          if (!day || !isValid(day)) {
                            console.error('Safari Debug - Invalid day at index:', dayIdx, day);
                            return null;
                          }
                          
                          const isToday = isSameDayCompat(day, new Date());
                          const isFirstOfMonth = format(day, 'd') === '1';
                          const monthName = format(day, 'MMM');
                          const year = format(day, 'yyyy');
                        
                        return (
                          <div
                            key={dayIdx}
                            className={`text-center text-xs font-medium transition-all duration-200 flex flex-col ${
                              isToday ? 'bg-gradient-to-b from-blue-500 to-blue-600 text-white shadow-lg scale-105 rounded-t-lg mx-0.5' : 'text-gray-700'
                            }`}
                            style={{ width: '70px', flexShrink: 0 }}
                          >
                            {/* Month label - prominent on 1st, subtle on other days */}
                            <div className={`text-[9px] uppercase tracking-wide pt-1 ${
                              isToday 
                                ? 'text-white font-bold' 
                                : isFirstOfMonth 
                                ? 'text-gray-800 font-bold' 
                                : 'text-gray-500 font-medium'
                            }`}>
                              {isFirstOfMonth ? `${monthName} ${year}` : monthName}
                            </div>
                            
                            {/* Day of week */}
                            <div className={`text-[10px] uppercase tracking-wider ${
                              isToday ? 'font-bold text-white/90' : 'font-bold text-gray-700'
                            }`}>
                              {format(day, 'EEE').substring(0, 3)}
                            </div>
                            
                            {/* Day number */}
                            <div className={`text-lg pb-1 ${
                              isToday ? 'font-bold text-white' : 'font-semibold text-gray-800'
                            }`}>
                              {format(day, 'd')}
                            </div>
                          </div>
                        );
                        } catch (error) {
                          console.error('Safari Debug - Error formatting date at index:', dayIdx, error);
                          return null;
                        }
                      })}
                    </div>
                  </div>
                </div>

                {/* Task Bars Container */}
                <div className="flex-1 relative" style={{ backgroundImage: `linear-gradient(90deg, transparent 0%, transparent calc(70px - 1px), rgba(209, 213, 219, 0.3) calc(70px - 1px), rgba(209, 213, 219, 0.3) 70px)`, backgroundSize: '70px 100%', backgroundRepeat: 'repeat' }}>
                  {/* Today Indicator Line */}
                  {todayPositionPx !== null && (
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-red-500 z-20 pointer-events-none"
                      style={{
                        left: `${todayPositionPx + 35}px`,
                        boxShadow: '0 0 8px rgba(239, 68, 68, 0.5)'
                      }}
                    >
                      <div className="absolute -top-2 -left-2 w-4 h-4 bg-red-500 rounded-full border-2 border-white shadow-lg" />
                    </div>
                  )}
                  <div style={{ minWidth: `${viewportDays.length * 70}px` }}>
                    {groupedTasks.map((group, groupIdx) => {
                      // Calculate min/max dates for category
                      let categoryMinIndex = Infinity;
                      let categoryMaxIndex = -Infinity;
                      
                      group.tasks.forEach(task => {
                        const position = getTaskPosition(task);
                        if (position) {
                          categoryMinIndex = Math.min(categoryMinIndex, position.startIndex);
                          categoryMaxIndex = Math.max(categoryMaxIndex, position.endIndex);
                        }
                      });
                      
                      const hasTasks = categoryMinIndex !== Infinity && categoryMaxIndex !== -Infinity;
                      const dayWidth = 70;
                      const categoryBarStartPx = hasTasks ? categoryMinIndex * dayWidth : 0;
                      const categoryBarWidthPx = hasTasks ? (categoryMaxIndex - categoryMinIndex + 1) * dayWidth : 0;
                      
                      return (
                      <div key={groupIdx}>
                      {/* Category spacing */}
                      <div 
                        className={`bg-gradient-to-r ${getCategoryColor(group.category.id).light} h-12 cursor-pointer hover:shadow-inner transition-all duration-200 relative`}
                        style={{ minWidth: `${viewportDays.length * 70}px` }}
                        onClick={() => toggleCategoryCollapse(group.category.id)}
                      >
                        {hasTasks && (
                          <div
                            className={`absolute h-8 bg-gradient-to-r ${getCategoryColor(group.category.id).bg} rounded-full border-2 ${getCategoryColor(group.category.id).border} shadow-lg`}
                            style={{
                              left: `${categoryBarStartPx + 4}px`,
                              width: `${categoryBarWidthPx - 8}px`,
                              top: '50%',
                              transform: 'translateY(-50%)'
                            }}
                          ></div>
                        )}
                      </div>

                      {/* Tasks */}
                      {!group.isCollapsed && group.tasks.map((task, taskIdx) => {
                        const position = getTaskPosition(task);
                        const isOverdue = isTaskOverdue(task);
                        const isCompleted = task.completed_date !== null;
                        const categoryColor = getCategoryColor(task.category_id);

                        // Calculate bar width and position
                        const dayWidth = 70; // Match the fixed day column width
                        const barStartPx = position ? position.startIndex * dayWidth : 0;
                        const barWidthPx = position ? (position.endIndex - position.startIndex + 1) * dayWidth : 0;

                        return (
                          <div 
                            key={taskIdx} 
                            className={`h-14 flex items-center hover:bg-surface/40 transition-colors relative bg-gradient-to-r ${getCategoryColor(group.category.id).light} bg-opacity-30`}
                            style={{ minWidth: `${viewportDays.length * 70}px` }}
                          >
                            {position && (
                              <div
                                onClick={() => openTaskDetail(task)}
                                onMouseEnter={(e) => {
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  setHoveredTaskId(task.id);
                                  setTooltipPos({ x: rect.left, y: rect.top });
                                }}
                                onMouseLeave={() => setHoveredTaskId(null)}
                                className={`h-8 absolute cursor-pointer transition-all duration-300 rounded-full ${
                                  isCompleted
                                    ? 'bg-gradient-to-r from-green-400 to-emerald-500 shadow-md hover:shadow-xl hover:scale-105 opacity-70'
                                    : isOverdue
                                    ? 'bg-gradient-to-r from-red-400 to-rose-500 shadow-md hover:shadow-xl hover:scale-105'
                                    : `bg-gradient-to-r ${categoryColor.bg} shadow-lg hover:shadow-2xl hover:scale-105 ${categoryColor.hover}`
                                }`}
                                style={{
                                  left: `${barStartPx + 4}px`,
                                  width: `${barWidthPx - 8}px`,
                                  top: '50%',
                                  transform: 'translateY(-50%)'
                                }}
                              >
                              </div>
                            )}
                            {hoveredTaskId === task.id && position && (
                              <div className="fixed bg-gray-900 text-white rounded-lg shadow-2xl p-3 z-50 text-sm max-w-xs pointer-events-none" style={{
                                left: `${tooltipPos.x}px`,
                                top: `${tooltipPos.y - 100}px`
                              }}>
                                <div className="font-semibold mb-1">{task.name}</div>
                                {task.description && <div className="text-gray-200 text-xs mb-2">{task.description}</div>}
                                <div className="text-gray-300 text-xs">
                                  {parsePlannerDate(task.start_date) && parsePlannerDate(task.end_date)
                                    ? `${format(parsePlannerDate(task.start_date) as Date, 'MMM d, yyyy')} → ${format(parsePlannerDate(task.end_date) as Date, 'MMM d, yyyy')}`
                                    : 'Dates not set'}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    );
                  })}
                  </div>
                </div>
              </div>
            </div>
          </div>
      )}

      {/* Bulk Note Actions */}
      {showBulkNoteActions && (
        <div className="fixed bottom-6 left-1/2 transform -translate-x-1/2 bg-surface rounded-lg shadow-2xl p-4 flex gap-3 z-50 border-2 border-yellow-500">
          <span className="text-sm font-medium text-gray-700 flex items-center">
            {selectedNoteIds.size} note{selectedNoteIds.size !== 1 ? 's' : ''} selected
          </span>
          <select
            onChange={async (e) => {
              const categoryId = e.target.value || null;
              for (const noteId of selectedNoteIds) {
                const note = notes.find(n => n.id === noteId);
                if (note) {
                  await supabase
                    .from('planner_notes')
                    .update({ category_id: categoryId, updated_by: currentUser })
                    .eq('id', noteId);
                }
              }
              await fetchNotes();
              setSelectedNoteIds(new Set());
              setShowBulkNoteActions(false);
            }}
            className="px-3 py-1.5 border rounded text-sm"
          >
            <option value="">Move to Category...</option>
            <option value="">No category</option>
            {categories.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <button
            onClick={async () => {
              if (confirm(`Delete ${selectedNoteIds.size} note(s)?`)) {
                for (const noteId of selectedNoteIds) {
                  await deleteNote(noteId);
                }
                setSelectedNoteIds(new Set());
                setShowBulkNoteActions(false);
              }
            }}
            className="px-3 py-1.5 bg-red-600 text-white rounded hover:bg-red-700 text-sm"
          >
            Delete
          </button>
          <button
            onClick={() => {
              setSelectedNoteIds(new Set());
              setShowBulkNoteActions(false);
            }}
            className="px-3 py-1.5 bg-gray-200 text-gray-800 rounded hover:bg-gray-300 text-sm"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Notes Board */}
      {selectedProjectId && (
        <div className="bg-gradient-to-br from-gray-50 to-surface rounded-2xl shadow-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="flex items-center text-xl font-bold text-gray-900">
              <StickyNote className="mr-2" size={24} />
              Note Board
            </h2>
            {!isPartner && (
              <button
                onClick={() => setShowNoteModal(true)}
                className="flex items-center px-3 py-2 bg-yellow-500 text-white rounded-lg hover:bg-yellow-600 shadow-md"
              >
                <Plus size={16} className="mr-2" />
                New Note
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {notes.map((note, idx) => {
              const categoryColor = note.category_id ? getCategoryColor(note.category_id) : null;
              const bgColor = categoryColor 
                ? categoryColor.light.replace('from-', 'bg-').replace(' to-', '').split(' ')[0]
                : 'bg-gray-100';
              const borderColor = categoryColor ? categoryColor.border : 'border-gray-300';
              const rotation = idx % 3 === 0 ? '-rotate-1' : idx % 3 === 1 ? 'rotate-1' : 'rotate-0';

              return (
                <div
                  key={note.id}
                  onClick={() => openNoteDetail(note)}
                  className={`${bgColor} ${borderColor} border-2 rounded-lg p-4 shadow-lg hover:shadow-2xl transition-all duration-200 ${rotation} relative group cursor-pointer ${
                    selectedNoteIds.has(note.id) ? 'ring-4 ring-blue-500' : ''
                  }`}
                  style={{ minHeight: '180px' }}
                >
                  {/* Selection checkbox */}
                  {!isPartner && <input
                    type="checkbox"
                    checked={selectedNoteIds.has(note.id)}
                    onChange={(e) => {
                      const newSelected = new Set(selectedNoteIds);
                      if (e.target.checked) {
                        newSelected.add(note.id);
                      } else {
                        newSelected.delete(note.id);
                      }
                      setSelectedNoteIds(newSelected);
                      setShowBulkNoteActions(newSelected.size > 0);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute top-2 left-2 w-5 h-5 rounded cursor-pointer z-10"
                  />}

                  {/* Delete button */}
                  {!isPartner && <button
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteNote(note.id);
                    }}
                    className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 p-1 hover:bg-red-100 rounded text-red-600 transition-opacity"
                    title="Delete note"
                  >
                    <X size={16} />
                  </button>}

                  {/* Title */}
                  <h3 className="font-bold text-gray-900 mb-2 pr-6 pl-8">
                    {note.title}
                  </h3>

                  {/* Category badge */}
                  {note.category_id && (() => {
                    const category = categories.find(c => c.id === note.category_id);
                    return category ? (
                      <div className="inline-block px-2 py-0.5 bg-surface/50 rounded-full text-xs font-medium text-gray-700 mb-2">
                        {category.name}
                      </div>
                    ) : null;
                  })()}

                  {/* Description */}
                  {note.description && (
                    <p className="text-sm text-gray-700 mb-3 whitespace-pre-wrap line-clamp-3">
                      {note.description}
                    </p>
                  )}
                </div>
              );
            })}

            {notes.length === 0 && (
              <div className="col-span-full text-center py-12 text-gray-400">
                <StickyNote size={48} className="mx-auto mb-3 opacity-30" />
                <p>No notes yet. Click "New Note" to create one!</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      {showProjectModal && isAdmin && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-lg p-6 w-96">
            <h2 className="text-xl font-bold mb-4">New Project</h2>
            <input
              type="text"
              placeholder="Project name"
              value={projectForm.name}
              onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-3 focus:ring-2 focus:ring-blue-500"
            />
            <textarea
              placeholder="Description"
              value={projectForm.description}
              onChange={(e) => setProjectForm({ ...projectForm, description: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-4 focus:ring-2 focus:ring-blue-500"
              rows={3}
            />
            <div className="flex gap-2">
              <button
                onClick={createProject}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                Create
              </button>
              <button
                onClick={() => setShowProjectModal(false)}
                className="flex-1 px-4 py-2 bg-gray-200 text-gray-800 rounded-lg hover:bg-gray-300"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showCategoryModal && isAdmin && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-lg p-6 w-96">
            <h2 className="text-xl font-bold mb-4">New Category</h2>
            <input
              type="text"
              placeholder="Category name"
              value={categoryForm.name}
              onChange={(e) => setCategoryForm({ ...categoryForm, name: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-4 focus:ring-2 focus:ring-blue-500"
            />
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-2">Select Color</label>
              <div className="grid grid-cols-4 gap-2 mb-3">
                {CATEGORY_COLORS.map((color, index) => (
                  <button
                    key={index}
                    type="button"
                    onClick={() => setCategoryForm({ ...categoryForm, color_index: index, custom_color: '' })}
                    className={`h-12 rounded-lg bg-gradient-to-r ${color.bg} border-2 transition-all ${
                      categoryForm.color_index === index && !categoryForm.custom_color ? 'border-gray-800 scale-110 shadow-lg' : 'border-gray-200 hover:scale-105'
                    }`}
                  />
                ))}
              </div>
              <div className="relative">
                <label className="block text-xs font-medium text-gray-600 mb-1">Or enter custom hex color</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="#FF5733"
                    value={categoryForm.custom_color}
                    onChange={(e) => setCategoryForm({ ...categoryForm, custom_color: e.target.value })}
                    className="flex-1 px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
                  />
                  {categoryForm.custom_color && (
                    <div 
                      className="w-12 h-10 rounded border-2 border-gray-300"
                      style={{ backgroundColor: categoryForm.custom_color }}
                    />
                  )}
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={createCategory}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                Create
              </button>
              <button
                onClick={() => setShowCategoryModal(false)}
                className="flex-1 px-4 py-2 bg-gray-200 text-gray-800 rounded-lg hover:bg-gray-300"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showEditCategoryModal && isAdmin && editingCategory && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-lg p-6 w-96">
            <h2 className="text-xl font-bold mb-4">Edit Category</h2>
            <input
              type="text"
              placeholder="Category name"
              value={editingCategory.name}
              onChange={(e) => setEditingCategory({ ...editingCategory, name: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-4 focus:ring-2 focus:ring-blue-500"
            />
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-2">Select Color</label>
              <div className="grid grid-cols-4 gap-2 mb-3">
                {CATEGORY_COLORS.map((color, index) => (
                  <button
                    key={index}
                    type="button"
                    onClick={() => setEditingCategory({ ...editingCategory, color_index: index, custom_color: null })}
                    className={`h-12 rounded-lg bg-gradient-to-r ${color.bg} border-2 transition-all ${
                      editingCategory.color_index === index && !editingCategory.custom_color ? 'border-gray-800 scale-110 shadow-lg' : 'border-gray-200 hover:scale-105'
                    }`}
                  />
                ))}
              </div>
              <div className="relative">
                <label className="block text-xs font-medium text-gray-600 mb-1">Or enter custom hex color</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="#FF5733"
                    value={editingCategory.custom_color || ''}
                    onChange={(e) => setEditingCategory({ ...editingCategory, custom_color: e.target.value })}
                    className="flex-1 px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
                  />
                  {editingCategory.custom_color && (
                    <div 
                      className="w-12 h-10 rounded border-2 border-gray-300"
                      style={{ backgroundColor: editingCategory.custom_color }}
                    />
                  )}
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={updateCategory}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                Save
              </button>
              <button
                onClick={() => {
                  setShowEditCategoryModal(false);
                  setEditingCategory(null);
                }}
                className="flex-1 px-4 py-2 bg-gray-200 text-gray-800 rounded-lg hover:bg-gray-300"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showTaskModal && isAdmin && categories.length > 0 && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-lg p-6 w-96">
            <h2 className="text-xl font-bold mb-4">New Task</h2>
            <input
              type="text"
              placeholder="Task name"
              value={taskForm.name}
              onChange={(e) => setTaskForm({ ...taskForm, name: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-3 focus:ring-2 focus:ring-blue-500"
            />
            <textarea
              placeholder="Description"
              value={taskForm.description}
              onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-3 focus:ring-2 focus:ring-blue-500"
              rows={2}
            />
            <select
              value={taskForm.category_id}
              onChange={(e) => setTaskForm({ ...taskForm, category_id: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-3 focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Select category</option>
              {categories.map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <input
              type="date"
              value={taskForm.start_date}
              onChange={(e) => setTaskForm({ ...taskForm, start_date: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-3 focus:ring-2 focus:ring-blue-500"
            />
            <input
              type="date"
              value={taskForm.end_date}
              onChange={(e) => setTaskForm({ ...taskForm, end_date: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-4 focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex gap-2">
              <button
                onClick={createTask}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                Create
              </button>
              <button
                onClick={() => setShowTaskModal(false)}
                className="flex-1 px-4 py-2 bg-gray-200 text-gray-800 rounded-lg hover:bg-gray-300"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Task Detail/Edit Modal */}
      {showTaskDetailModal && selectedTask && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-lg p-6 w-[500px] max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold">Task Details</h2>
              <button
                onClick={() => {
                  setShowTaskDetailModal(false);
                  setSelectedTask(null);
                }}
                className="p-1 hover:bg-gray-100 rounded"
              >
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Task Name</label>
                <input
                  type="text"
                  value={selectedTask.name}
                  onChange={(e) => setSelectedTask({ ...selectedTask, name: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                  disabled={!isAdmin}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Description / Notes</label>
                <textarea
                  value={selectedTask.description || ''}
                  onChange={(e) => setSelectedTask({ ...selectedTask, description: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                  rows={6}
                  placeholder="Add task notes or description..."
                  disabled={!isAdmin}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Start Date</label>
                  <input
                    type="date"
                    value={utilNormalizeDateInput(selectedTask.start_date)}
                    onChange={(e) => setSelectedTask({ ...selectedTask, start_date: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                    disabled={!isAdmin}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">End Date</label>
                  <input
                    type="date"
                    value={utilNormalizeDateInput(selectedTask.end_date)}
                    onChange={(e) => setSelectedTask({ ...selectedTask, end_date: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                    disabled={!isAdmin}
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                <div className="flex items-center gap-2">
                  {selectedTask.completed_date ? (
                    <div className="px-3 py-2 bg-green-100 text-green-800 rounded-lg font-medium">
                      {parsePlannerDate(selectedTask.completed_date)
                        ? `Completed on ${format(parsePlannerDate(selectedTask.completed_date) as Date, 'MMM d, yyyy')}`
                        : 'Completed'}
                    </div>
                  ) : isTaskOverdue(selectedTask) ? (
                    <div className="px-3 py-2 bg-red-100 text-red-800 rounded-lg font-medium flex items-center gap-2">
                      <AlertCircle size={16} />
                      Overdue
                    </div>
                  ) : (
                    <div className="px-3 py-2 bg-blue-100 text-blue-800 rounded-lg font-medium">
                      In Progress
                    </div>
                  )}
                </div>
              </div>

              {isAdmin && (
                <div className="flex gap-2 pt-4 border-t">
                  <button
                    onClick={() => {
                      updateTask(selectedTask.id, {
                        name: selectedTask.name,
                        description: selectedTask.description,
                        start_date: selectedTask.start_date,
                        end_date: selectedTask.end_date
                      });
                      setShowTaskDetailModal(false);
                      setSelectedTask(null);
                    }}
                    className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Save Changes
                  </button>
                  <button
                    onClick={() => deleteTask(selectedTask.id)}
                    className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700"
                  >
                    Delete
                  </button>
                  <button
                    onClick={() => {
                      setShowTaskDetailModal(false);
                      setSelectedTask(null);
                    }}
                    className="px-4 py-2 bg-gray-200 text-gray-800 rounded-lg hover:bg-gray-300"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* New Note Modal */}
      {showNoteModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-lg p-6 w-96">
            <h2 className="text-xl font-bold mb-4">New Note</h2>
            <input
              type="text"
              placeholder="Note title"
              value={noteForm.title}
              onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-3 focus:ring-2 focus:ring-yellow-500"
            />
            <textarea
              placeholder="Description (optional)"
              value={noteForm.description}
              onChange={(e) => setNoteForm({ ...noteForm, description: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-3 focus:ring-2 focus:ring-yellow-500"
              rows={4}
            />
            <select
              value={noteForm.category_id}
              onChange={(e) => setNoteForm({ ...noteForm, category_id: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg mb-4 focus:ring-2 focus:ring-yellow-500"
            >
              <option value="">No category (just a note)</option>
              {categories.map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <div className="flex gap-2">
              <button
                onClick={createNote}
                className="flex-1 px-4 py-2 bg-yellow-500 text-white rounded-lg hover:bg-yellow-600"
              >
                Create
              </button>
              <button
                onClick={() => setShowNoteModal(false)}
                className="flex-1 px-4 py-2 bg-gray-200 text-gray-800 rounded-lg hover:bg-gray-300"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Note Detail Modal */}
      {showNoteDetailModal && selectedNote && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-lg p-6 w-[600px] max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold">Note Details</h2>
              <button
                onClick={() => {
                  setShowNoteDetailModal(false);
                  setSelectedNote(null);
                  setNoteComments([]);
                }}
                className="p-1 hover:bg-gray-100 rounded"
              >
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Title</label>
                <input
                  type="text"
                  value={selectedNote.title}
                  onChange={(e) => setSelectedNote({ ...selectedNote, title: e.target.value })}
                  readOnly={isPartner}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 read-only:bg-gray-50"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                <textarea
                  value={selectedNote.description || ''}
                  onChange={(e) => setSelectedNote({ ...selectedNote, description: e.target.value })}
                  readOnly={isPartner}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 read-only:bg-gray-50"
                  rows={4}
                  placeholder="Add note description..."
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Category</label>
                <select
                  value={selectedNote.category_id || ''}
                  onChange={(e) => setSelectedNote({ ...selectedNote, category_id: e.target.value || null })}
                  disabled={isPartner}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">No category (just a note)</option>
                  {categories.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>

              {/* Comments Section */}
              <div className="border-t pt-4">
                <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
                  <StickyNote size={20} />
                  Comments ({noteComments.length})
                </h3>
                
                {/* Comments List */}
                <div className="space-y-3 mb-4 max-h-60 overflow-y-auto">
                  {noteComments.length === 0 ? (
                    <p className="text-sm text-gray-500 italic">No comments yet. Be the first to add one!</p>
                  ) : (
                    noteComments.map((comment) => (
                      <div key={comment.id} className="bg-gray-50 rounded-lg p-3">
                        <div className="flex items-start justify-between mb-1">
                          <span className="text-sm font-medium text-gray-900">{comment.author_name}</span>
                          <span className="text-xs text-gray-500">
                            {format(parsePlannerDate(comment.created_at) || parseISO(comment.created_at), 'MMM d, yyyy h:mm a')}
                          </span>
                        </div>
                        <p className="text-sm text-gray-700 whitespace-pre-wrap">{comment.comment_text}</p>
                      </div>
                    ))
                  )}
                </div>

                {/* Add Comment */}
                <div className="space-y-2">
                  <textarea
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Add a comment..."
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 text-sm"
                    rows={3}
                  />
                  <button
                    onClick={addComment}
                    disabled={!commentText.trim()}
                    className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm"
                  >
                    Add Comment
                  </button>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-2 pt-4 border-t">
                {!isPartner && <button
                  onClick={() => {
                    updateNote();
                    setShowNoteDetailModal(false);
                    setSelectedNote(null);
                    setNoteComments([]);
                  }}
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                >
                  Save Changes
                </button>}
                
                {!isPartner && selectedNote.category_id && (
                  <button
                    onClick={() => {
                      setPromotingNote(selectedNote);
                      setShowPromoteNoteModal(true);
                      setShowNoteDetailModal(false);
                    }}
                    className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700"
                  >
                    <CalendarIcon size={16} />
                    Add to Gantt
                  </button>
                )}

                {!isPartner && <button
                  onClick={() => {
                    deleteNote(selectedNote.id);
                  }}
                  className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700"
                >
                  Delete
                </button>}
                
                <button
                  onClick={() => {
                    setShowNoteDetailModal(false);
                    setSelectedNote(null);
                    setNoteComments([]);
                  }}
                  className="px-4 py-2 bg-gray-200 text-gray-800 rounded-lg hover:bg-gray-300"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Promote Note to Task Modal */}
      {showPromoteNoteModal && promotingNote && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-lg p-6 w-96">
            <h2 className="text-xl font-bold mb-4">Add to Gantt Chart</h2>
            <p className="text-sm text-gray-600 mb-4">
              Set dates to add "<strong>{promotingNote.title}</strong>" to the gantt chart as a task.
            </p>
            <div className="mb-3">
              <label className="block text-sm font-medium text-gray-700 mb-1">Start Date</label>
              <input
                type="date"
                value={promoteForm.start_date}
                onChange={(e) => setPromoteForm({ ...promoteForm, start_date: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-green-500"
              />
            </div>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">End Date</label>
              <input
                type="date"
                value={promoteForm.end_date}
                onChange={(e) => setPromoteForm({ ...promoteForm, end_date: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-green-500"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={promoteNoteToTask}
                className="flex-1 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700"
              >
                Add to Gantt
              </button>
              <button
                onClick={() => {
                  setShowPromoteNoteModal(false);
                  setPromotingNote(null);
                }}
                className="flex-1 px-4 py-2 bg-gray-200 text-gray-800 rounded-lg hover:bg-gray-300"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}