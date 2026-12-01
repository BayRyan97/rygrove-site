import React, { useState, useEffect, useRef } from 'react';
import { Plus, RefreshCw, MapPin, ChevronDown, DollarSign, User, Store, Upload, Trash2, X, Copy } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { format, parseISO, differenceInMinutes, addDays } from 'date-fns';
import { useAudioFeedback } from '../lib/useAudioFeedback';

const downloadReceipt = async (url: string, filename?: string) => {
  try {
    // Clean the URL by removing newlines and URL-encoded newlines
    const cleanUrl = url.trim().replace(/%0A/g, '').replace(/\n/g, '');
    const response = await fetch(cleanUrl);
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename || 'receipt.jpg';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(blobUrl);
  } catch (error) {
    console.error('Error downloading receipt:', error);
    alert('Failed to download receipt. Please try again.');
  }
};

interface Profile {
  id: string;
  full_name: string;
}

interface Expense {
  id?: string;
  amount: number;
  description: string;
  receipt_url?: string | null;
  receipt_image_url?: string | null;
  retailer_id?: string | null;
  retailer_name?: string;
}

interface TimeEntry {
  id: string;
  date: string;
  is_full_day: boolean;
  start_time: string;
  end_time: string;
  location: string;
  has_lunch_break: boolean;
  lunch_break: string | null;
  notes: string | null;
  user_id: string;
  full_name: string;
  // Extra people on the same punch (admins/supervisors). Each gets their own
  // time entry on submit; user_id/full_name is the first person.
  crew: Profile[];
  expenses: Expense[];
  work_type?: string[];
  work_type_other?: string | null;
}

const LUNCH_BREAK_OPTIONS = [
  { label: '30 minutes', value: '00:30' },
  { label: '45 minutes', value: '00:45' },
  { label: '1 hour', value: '01:00' },
];

export function TimeEntriesPage() {
  const { playErrorSound, playSuccessSound } = useAudioFeedback();
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [userId, setUserId] = useState<string>('');
  const [currentUserProfile, setCurrentUserProfile] = useState<Profile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSupervisor, setIsSupervisor] = useState(false);
  const [locations, setLocations] = useState<string[]>([]);
  const [retailers, setRetailers] = useState<{ id: string; name: string }[]>([]);
  const [employees, setEmployees] = useState<Profile[]>([]);
  const [activeDropdownIndex, setActiveDropdownIndex] = useState<number | null>(null);
  const [activeEmployeeDropdownIndex, setActiveEmployeeDropdownIndex] = useState<number | null>(null);
  const [activeRetailerDropdownIndex, setActiveRetailerDropdownIndex] = useState<{ entry: number, expense: number } | null>(null);
  const [employeeHighlight, setEmployeeHighlight] = useState<Record<number, number>>({});
  // Search text in each entry's Employees box (separate from the chosen people)
  const [employeeSearch, setEmployeeSearch] = useState<Record<number, string>>({});
  const [locationHighlight, setLocationHighlight] = useState<Record<number, number>>({});
  const [retailerHighlight, setRetailerHighlight] = useState<Record<string, number>>({});
  const dropdownRef = useRef<HTMLDivElement>(null);
  const employeeDropdownRef = useRef<HTMLDivElement>(null);
  const retailerDropdownRef = useRef<HTMLDivElement>(null);
  const entryRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Add click-away event listeners
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      // Handle employee dropdown
      if (employeeDropdownRef.current && !employeeDropdownRef.current.contains(event.target as Node)) {
        setActiveEmployeeDropdownIndex(null);
      }
      
      // Handle location dropdown
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setActiveDropdownIndex(null);
      }
      
      // Handle retailer dropdown
      if (retailerDropdownRef.current && !retailerDropdownRef.current.contains(event.target as Node)) {
        setActiveRetailerDropdownIndex(null);
      }
    }

    // Add event listener
    document.addEventListener('mousedown', handleClickOutside);
    
    // Cleanup
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const createDefaultEntry = (): TimeEntry => {
    // Get today's date in local timezone (not UTC)
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    const localDate = `${year}-${month}-${day}`;

    return {
      id: crypto.randomUUID(),
      date: localDate,
      is_full_day: true,
      start_time: '08:00',
      end_time: '16:30',
      location: '',
      has_lunch_break: true,
      lunch_break: '00:30',
      notes: '',
      user_id: (isAdmin || isSupervisor) ? '' : userId,
      full_name: (isAdmin || isSupervisor) ? '' : (currentUserProfile?.full_name || ''),
      crew: [],
      expenses: [],
      work_type: [],
      work_type_other: null
    };
  };

  const createDefaultExpense = (): Expense => ({
    amount: 0,
    description: '',
    receipt_url: null,
    receipt_image_url: null,
    retailer_id: null,
    retailer_name: ''
  });

  const fetchLocations = async () => {
    try {
      // Fetch ALL time entries using pagination to bypass 1000 row limit
      let allEntries: any[] = [];
      let page = 0;
      const pageSize = 1000;
      let hasMore = true;
      
      while (hasMore) {
        const { data, error } = await supabase
          .from('time_entries')
          .select('location')
          .not('location', 'is', null)
          .range(page * pageSize, (page + 1) * pageSize - 1);

        if (error) throw error;
        
        if (data && data.length > 0) {
          allEntries = [...allEntries, ...data];
          hasMore = data.length === pageSize;
          page++;
        } else {
          hasMore = false;
        }
      }
      
      const locationsFromEntries = Array.from(new Set(allEntries.map(entry => entry.location)));

      // Also fetch saved estimate job names and include them as possible locations
      const { data: estimateData, error: estimateError } = await supabase
        .from('estimate_worksheets')
        .select('job_name');

      if (estimateError) {
        console.error('Error fetching estimates for locations:', estimateError);
      }

      const estimateNames: string[] = (estimateData || [])
        .map((e: any) => (e.job_name || '').replace(/ v\d+$/, ''))
        .filter((n: string) => n && n.trim().length > 0);
      console.log('Estimate job names:', estimateNames);

      const combined = Array.from(new Set([...locationsFromEntries, ...estimateNames])).sort();
      console.log('Final combined locations:', combined);
      setLocations(combined);
    } catch (error) {
      console.error('Error fetching locations:', error);
    }
  };

  useEffect(() => {
    const fetchUserData = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        setUserId(user.id);
        const { data: profile } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', user.id)
          .single();
        
        if (profile) {
          setCurrentUserProfile(profile);
          const userIsAdmin = profile.role === 'admin';
          const userIsSupervisor = profile.role === 'supervisor';
          setIsAdmin(userIsAdmin);
          setIsSupervisor(userIsSupervisor);

          if (userIsAdmin || userIsSupervisor) {
            const { data: employeesData } = await supabase
              .from('profiles')
              .select('id, full_name')
              .neq('role', 'partner')
              .order('full_name');
            
            if (employeesData) {
              setEmployees(employeesData);
            }
          }

          setEntries([createDefaultEntry()]);
        }
      }
    };

    const fetchRetailers = async () => {
      const { data } = await supabase
        .from('retailers')
        .select('id, name')
        .order('name');
      
      if (data) {
        setRetailers(data);
      }
    };

    fetchUserData();
    fetchLocations();
    fetchRetailers();
  }, []);

  const calculateEntryHours = (entry: TimeEntry): number => {
    if (entry.is_full_day) {
      return entry.has_lunch_break && entry.lunch_break ? 7.5 : 8;
    }

    const startTime = parseISO(`2000-01-01T${entry.start_time}`);
    const endTime = parseISO(`2000-01-01T${entry.end_time}`);
    let minutes = differenceInMinutes(endTime, startTime);

    if (entry.has_lunch_break && entry.lunch_break) {
      const [hours, mins] = entry.lunch_break.split(':').map(Number);
      minutes -= (hours * 60 + mins);
    }

    return Number((minutes / 60).toFixed(2));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validate all required fields
    for (const entry of entries) {
      // Validate date
      if (!entry.date || entry.date.trim() === '') {
        playErrorSound('random');
        console.error('❌ Validation Error: Please enter a date for every time entry.');
        setTimeout(() => {
          alert('Please enter a date for every time entry.');
        }, 100);
        return;
      }

      // Validate employee/name selection (required for admins/supervisors)
      if ((isAdmin || isSupervisor) && !entry.user_id) {
        playErrorSound('random');
        console.error('❌ Validation Error: Please select an employee for every time entry.');
        setTimeout(() => {
          alert('Please select an employee for every time entry.');
        }, 100);
        return;
      }

      // Validate location
      if (!entry.location || entry.location.trim() === '') {
        playErrorSound('random');
        console.error('❌ Validation Error: Please enter a location for every time entry.');
        setTimeout(() => {
          alert('Please enter a location for every time entry.');
        }, 100);
        return;
      }

      // Validate start and end times for partial days
      if (!entry.is_full_day) {
        if (!entry.start_time || entry.start_time.trim() === '') {
          playErrorSound('random');
          console.error('❌ Validation Error: Please enter a start time for every partial day entry.');
          setTimeout(() => {
            alert('Please enter a start time for every partial day entry.');
          }, 100);
          return;
        }
        if (!entry.end_time || entry.end_time.trim() === '') {
          playErrorSound('random');
          console.error('❌ Validation Error: Please enter an end time for every partial day entry.');
          setTimeout(() => {
            alert('Please enter an end time for every partial day entry.');
          }, 100);
          return;
        }
      }

      // Validate work_type selection: at least one must be selected per entry
      if (!entry.work_type || entry.work_type.length === 0) {
        // Play sound immediately and log error
        playErrorSound('random');
        console.error('❌ Validation Error: Please select at least one Work Type for every time entry.');
        // Delay alert to let audio play first
        setTimeout(() => {
          alert('Please select at least one Work Type for every time entry.');
        }, 100);
        return;
      }
      if (entry.work_type.includes('Other')) {
        // Default to 'Other' if the free text box is empty
        entry.work_type_other = entry.work_type_other?.trim() || 'Other';
      }

      // Validate expenses
      for (let i = 0; i < entry.expenses.length; i++) {
        const expense = entry.expenses[i];
        
        if (!expense.amount || expense.amount <= 0) {
          playErrorSound('random');
          console.error('❌ Validation Error: Please enter a valid amount for all expenses.');
          setTimeout(() => {
            alert('Please enter a valid amount for all expenses.');
          }, 100);
          return;
        }

        if (!expense.retailer_name || expense.retailer_name.trim() === '') {
          playErrorSound('random');
          console.error('❌ Validation Error: Please enter a retailer for all expenses.');
          setTimeout(() => {
            alert('Please enter a retailer for all expenses.');
          }, 100);
          return;
        }

        if (!expense.description || expense.description.trim() === '') {
          playErrorSound('random');
          console.error('❌ Validation Error: Please enter a description for all expenses.');
          setTimeout(() => {
            alert('Please enter a description for all expenses.');
          }, 100);
          return;
        }
      }
    }

    const entriesOver8Hours = entries.filter(entry => calculateEntryHours(entry) > 8);

    if (entriesOver8Hours.length > 0) {
      const entryList = entriesOver8Hours.map(entry => {
        const hours = calculateEntryHours(entry);
        const name = isAdmin
          ? [entry.full_name, ...(entry.crew || []).map(c => c.full_name)].join(', ')
          : 'this employee';
        return `${name} on ${format(parseISO(entry.date), 'MM/dd/yyyy')}: ${hours} hours`;
      }).join('\n');

      const confirmMessage = `The following entries are for more than 8 hours:\n\n${entryList}\n\nAre you sure you want to submit these entries?`;

      if (!window.confirm(confirmMessage)) {
        return;
      }
    }

    setIsSubmitting(true);

    try {
      for (const entry of entries) {
        // Everyone on this punch gets their own row; expenses go on the first person's only
        const people = (isAdmin || isSupervisor)
          ? [{ id: entry.user_id, full_name: entry.full_name }, ...(entry.crew || [])]
          : [{ id: userId, full_name: currentUserProfile?.full_name || '' }];

        // Prepare work_type payload. If 'Other' selected, concat reason into the stored value.
        const workTypeForDb = (entry.work_type || []).map(wt => {
          if (wt === 'Other') {
            return entry.work_type_other && entry.work_type_other.trim() !== ''
              ? `Other: ${entry.work_type_other.trim()}`
              : 'Other';
          }
          return wt;
        });

        // One insert for the whole crew, so it's all-or-nothing
        const { data: insertedEntries, error: timeEntryError } = await supabase
          .from('time_entries')
          .insert(people.map(person => ({
            date: entry.date,
            is_full_day: entry.is_full_day,
            start_time: entry.is_full_day ? '08:00' : entry.start_time,
            end_time: entry.is_full_day ? '16:30' : entry.end_time,
            location: entry.location,
            lunch_break: entry.has_lunch_break ? entry.lunch_break : null,
            notes: entry.notes,
            user_id: person.id,
            full_name: person.full_name,
            work_type: workTypeForDb,
            work_type_other: entry.work_type_other || null
          })))
          .select();

        if (timeEntryError || !insertedEntries || insertedEntries.length === 0) {
          console.error('Time entry error:', timeEntryError);
          throw new Error('Failed to save time entry');
        }

        // Expenses attach to the first person's entry only
        const timeEntry = insertedEntries.find(e => e.user_id === people[0].id) || insertedEntries[0];

        if (entry.expenses.length > 0) {
          for (const expense of entry.expenses) {
            if (expense.receipt_url && expense.receipt_url.startsWith('blob:')) {
              try {
                const response = await fetch(expense.receipt_url);
                const blob = await response.blob();
                const fileExt = blob.type.split('/')[1];
                const fileName = `${crypto.randomUUID()}.${fileExt}`;
                const filePath = `${(isAdmin || isSupervisor) ? entry.user_id : userId}/${fileName}`;

                const { error: uploadError } = await supabase.storage
                  .from('receipts')
                  .upload(filePath, blob);

                if (uploadError) throw uploadError;

                const { data: { publicUrl } } = supabase.storage
                  .from('receipts')
                  .getPublicUrl(filePath);

                expense.receipt_url = publicUrl;
                expense.receipt_image_url = publicUrl;
              } catch (uploadError) {
                console.error('Receipt upload error:', uploadError);
              }
            }

            let retailerId = expense.retailer_id;
            const retailerName = expense.retailer_name?.trim();
            if (retailerName && !retailerId) {
              const { data: existingRetailers, error: retailerLookupError } = await supabase
                .from('retailers')
                .select('id')
                .eq('name', retailerName)
                .limit(1);

              if (retailerLookupError) throw retailerLookupError;

              if (existingRetailers && existingRetailers.length > 0) {
                retailerId = existingRetailers[0].id;
              } else {
                const { data: insertedRetailer, error: retailerInsertError } = await supabase
                  .from('retailers')
                  .insert({ name: retailerName })
                  .select('id')
                  .single();

                if (retailerInsertError) {
                  if (retailerInsertError.code === '23505') {
                    const { data: duplicateRetailers, error: duplicateLookupError } = await supabase
                      .from('retailers')
                      .select('id')
                      .eq('name', retailerName)
                      .limit(1);

                    if (duplicateLookupError || !duplicateRetailers || duplicateRetailers.length === 0) {
                      throw duplicateLookupError || retailerInsertError;
                    }

                    retailerId = duplicateRetailers[0].id;
                  } else {
                    throw retailerInsertError;
                  }
                } else {
                  retailerId = insertedRetailer.id;
                }
              }
            }

            const { error: expenseError } = await supabase
              .from('expenses')
              .insert({
                time_entry_id: timeEntry.id,
                user_id: (isAdmin || isSupervisor) ? entry.user_id : userId,
                date: entry.date,
                location: entry.location,
                amount: expense.amount,
                description: expense.description,
                retailer_id: retailerId,
                receipt_url: expense.receipt_url,
                receipt_image_url: expense.receipt_image_url
              });

            if (expenseError) throw expenseError;
          }
        }
      }

      setEntries([createDefaultEntry()]);
      setEmployeeSearch({});
      await fetchLocations();
      playSuccessSound();
      console.log('✅ Success: Time entries and expenses submitted successfully!');
      setTimeout(() => {
        alert('Time entries and expenses submitted successfully!');
      }, 100);
    } catch (error) {
      console.error('Error submitting entries:', error);
      // Play sound immediately and log error
      playErrorSound('random');
      console.error('❌ Submission Error: Failed to submit entries. Please try again.');
      // Delay alert to let audio play first
      setTimeout(() => {
        alert('Failed to submit entries. Please try again.');
      }, 100);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEmployeeSelect = (employeeId: string, employeeName: string, entryIndex: number) => {
    if (!isAdmin && !isSupervisor) return; // Only allow Admins and Supervisors to select employees

    const newEntries = [...entries];
    const entry = newEntries[entryIndex];
    const alreadyChosen = entry.user_id === employeeId || (entry.crew || []).some(c => c.id === employeeId);
    if (!alreadyChosen) {
      if (!entry.user_id) {
        entry.user_id = employeeId;
        entry.full_name = employeeName;
      } else {
        entry.crew = [...(entry.crew || []), { id: employeeId, full_name: employeeName }];
      }
    }
    setEntries(newEntries);
    setEmployeeSearch(prev => ({ ...prev, [entryIndex]: '' }));
    setEmployeeHighlight(prev => ({ ...prev, [entryIndex]: 0 }));
    setActiveEmployeeDropdownIndex(null);
  };

  const handleEmployeeRemove = (employeeId: string, entryIndex: number) => {
    const newEntries = [...entries];
    const entry = newEntries[entryIndex];
    if (entry.user_id === employeeId) {
      // Promote the next person to first (they'll carry any expenses)
      const [next, ...rest] = entry.crew || [];
      entry.user_id = next?.id || '';
      entry.full_name = next?.full_name || '';
      entry.crew = rest;
    } else {
      entry.crew = (entry.crew || []).filter(c => c.id !== employeeId);
    }
    setEntries(newEntries);
  };

  // People not yet on this entry whose name starts with the search text
  const availableEmployees = (entry: TimeEntry, entryIndex: number) => {
    const search = (employeeSearch[entryIndex] || '').toLowerCase();
    const chosen = new Set([entry.user_id, ...(entry.crew || []).map(c => c.id)]);
    return employees.filter(emp => !chosen.has(emp.id) && emp.full_name.toLowerCase().startsWith(search));
  };

  const handleLocationSelect = (location: string, entryIndex: number) => {
    const newEntries = [...entries];
    newEntries[entryIndex].location = location;
    setEntries(newEntries);
    setActiveDropdownIndex(null);
  };

  const addSameDayEntry = () => {
    const newEntry = createDefaultEntry();
    setEntries([...entries, newEntry]);
    // Scroll to new entry after state update
    setTimeout(() => {
      const element = entryRefs.current.get(newEntry.id);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 100);
  };

  const clearForm = () => {
    if (window.confirm('Are you sure you want to clear all entries from the form? This will not affect any saved data.')) {
      setIsClearing(true);
      try {
        setEntries([createDefaultEntry()]);
      } finally {
        setIsClearing(false);
      }
    }
  };

  const removeEntry = (entryIndex: number) => {
    if (entries.length === 1) {
      // If it's the last entry, just clear it instead of removing
      setEntries([createDefaultEntry()]);
    } else {
      const newEntries = entries.filter((_, index) => index !== entryIndex);
      setEntries(newEntries);
    }
  };

  const duplicateEntry = (entryIndex: number) => {
    const entryToDuplicate = entries[entryIndex];
    const newEntry: TimeEntry = {
      ...entryToDuplicate,
      crew: [...(entryToDuplicate.crew || [])],
      id: crypto.randomUUID(),
      date: format(addDays(parseISO(entryToDuplicate.date), 1), 'yyyy-MM-dd'),
      expenses: [] // Clear expenses for the new entry
    };
    const newEntries = [...entries];
    newEntries.splice(entryIndex + 1, 0, newEntry);
    setEntries(newEntries);
    // Scroll to duplicated entry after state update
    setTimeout(() => {
      const element = entryRefs.current.get(newEntry.id);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 100);
  };

  const addExpense = (entryIndex: number) => {
    const newEntries = [...entries];
    newEntries[entryIndex].expenses.push(createDefaultExpense());
    setEntries(newEntries);
  };

  const removeExpense = (entryIndex: number, expenseIndex: number) => {
    const newEntries = [...entries];
    newEntries[entryIndex].expenses.splice(expenseIndex, 1);
    setEntries(newEntries);
  };

  const updateExpense = (entryIndex: number, expenseIndex: number, updates: Partial<Expense>) => {
    const newEntries = [...entries];
    newEntries[entryIndex].expenses[expenseIndex] = {
      ...newEntries[entryIndex].expenses[expenseIndex],
      ...updates
    };
    setEntries(newEntries);
  };

  const handleFileUpload = async (entryIndex: number, expenseIndex: number, file: File) => {
    try {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error('File size must be less than 5MB');
      }

      const allowedTypes = ['image/jpeg', 'image/png', 'image/heic', 'image/heif'];
      if (!allowedTypes.includes(file.type)) {
        throw new Error('Only JPEG, PNG, HEIC, and HEIF images are allowed');
      }

      const fileExt = file.name.split('.').pop();
      const fileName = `${crypto.randomUUID()}.${fileExt}`;
      const filePath = `${userId}/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('receipts')
        .upload(filePath, file, {
          cacheControl: '3600',
          upsert: false
        });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage
        .from('receipts')
        .getPublicUrl(filePath);

      updateExpense(entryIndex, expenseIndex, {
        receipt_url: publicUrl,
        receipt_image_url: publicUrl
      });
    } catch (error) {
      console.error('Error uploading file:', error);
      // Play error sound immediately
      playErrorSound('random');
      if (error instanceof Error) {
        console.error('❌ File Upload Error:', error.message);
        // Delay alert to let audio play first
        setTimeout(() => {
          alert(error.message);
        }, 100);
      } else {
        console.error('❌ File Upload Error: Failed to upload receipt.');
        // Delay alert to let audio play first
        setTimeout(() => {
          alert('Failed to upload receipt. Please try again.');
        }, 100);
      }
    }
  };

  // Note: per-entry filtering is applied when rendering dropdowns using the entry's current input value.

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit}>
        <div className="space-y-6 mb-8">
          {entries.map((entry, entryIndex) => (
            <div 
              key={entry.id} 
              ref={(el) => {
                if (el) entryRefs.current.set(entry.id, el);
                else entryRefs.current.delete(entry.id);
              }}
              className="bg-surface rounded-lg shadow-sm p-6 border border-gray-200"
            >
              <div className="flex justify-between items-start mb-4">
                <h3 className="text-lg font-medium text-gray-900">
                  Time Entry {entryIndex + 1}
                </h3>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => duplicateEntry(entryIndex)}
                    className="text-blue-600 hover:text-blue-800"
                    title="Duplicate this entry"
                  >
                    <Copy className="h-5 w-5" />
                  </button>
                  {entries.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeEntry(entryIndex)}
                      className="text-red-600 hover:text-red-800"
                    >
                      <Trash2 className="h-5 w-5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
                {(isAdmin || isSupervisor) && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Employees <span className="text-gray-400 font-normal">(add everyone on this job)</span>
                    </label>
                    {entry.user_id && (
                      <div className="flex flex-wrap gap-1.5 mb-1.5">
                        {[{ id: entry.user_id, full_name: entry.full_name }, ...(entry.crew || [])].map(person => (
                          <span key={person.id} className="inline-flex items-center gap-1 bg-blue-50 border border-blue-200 text-blue-800 rounded-full pl-2.5 pr-1 py-0.5 text-sm">
                            {person.full_name}
                            <button
                              type="button"
                              onClick={() => handleEmployeeRemove(person.id, entryIndex)}
                              className="p-0.5 rounded-full hover:bg-blue-100"
                              title={`Remove ${person.full_name}`}
                            >
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="relative" ref={employeeDropdownRef}>
                      <User className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
                      <input
                        type="text"
                        value={employeeSearch[entryIndex] || ''}
                        onChange={(e) => {
                          setEmployeeSearch(prev => ({ ...prev, [entryIndex]: e.target.value }));
                          setEmployeeHighlight(prev => ({ ...prev, [entryIndex]: 0 }));
                          setActiveEmployeeDropdownIndex(entryIndex);
                        }}
                        onClick={() => {
                          setActiveEmployeeDropdownIndex(entryIndex);
                          setEmployeeHighlight(prev => ({ ...prev, [entryIndex]: 0 }));
                        }}
                        onKeyDown={(e) => {
                          const filtered = availableEmployees(entry, entryIndex);
                          const max = filtered.length - 1;
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setActiveEmployeeDropdownIndex(entryIndex);
                            setEmployeeHighlight(prev => ({ ...prev, [entryIndex]: Math.min((prev[entryIndex] ?? 0) + 1, Math.max(0, max)) }));
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setEmployeeHighlight(prev => ({ ...prev, [entryIndex]: Math.max((prev[entryIndex] ?? 0) - 1, 0) }));
                          } else if (e.key === 'Enter') {
                            if (filtered.length > 0) {
                              e.preventDefault();
                              const idx = employeeHighlight[entryIndex] ?? 0;
                              const chosen = filtered[Math.max(0, Math.min(idx, max))];
                              if (chosen) handleEmployeeSelect(chosen.id, chosen.full_name, entryIndex);
                            }
                          } else if (e.key === 'Backspace' && !(employeeSearch[entryIndex] || '')) {
                            // Backspace on an empty box removes the last person added
                            const last = (entry.crew || []).length > 0 ? entry.crew[entry.crew.length - 1].id : entry.user_id;
                            if (last) handleEmployeeRemove(last, entryIndex);
                          } else if (e.key === 'Escape') {
                            setActiveEmployeeDropdownIndex(null);
                          }
                        }}
                        className="w-full pl-8 pr-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                        placeholder={entry.user_id ? 'Add another person' : 'Select employee(s)'}
                      />
                      {activeEmployeeDropdownIndex === entryIndex && availableEmployees(entry, entryIndex).length > 0 && (
                          <div className="absolute z-10 w-full mt-1 bg-surface rounded-lg shadow-lg border border-gray-200 max-h-60 overflow-y-auto">
                            {availableEmployees(entry, entryIndex).map((employee, i) => (
                                <button
                                  key={employee.id}
                                  type="button"
                                  onClick={() => handleEmployeeSelect(employee.id, employee.full_name, entryIndex)}
                                  className={`w-full px-4 py-2 text-left hover:bg-gray-50 ${((employeeHighlight[entryIndex] ?? 0) === i) ? 'bg-gray-100' : ''}`}
                                >
                                  {employee.full_name}
                                </button>
                              ))}
                          </div>
                        )}
                    </div>
                    {(entry.crew || []).length > 0 && (
                      <p className="text-xs text-gray-500 mt-1">
                        Creates {1 + entry.crew.length} separate entries.{entry.expenses.length > 0 ? ` Expenses are logged once, under ${entry.full_name}.` : ''}
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Date</label>
                  <input
                    type="date"
                    value={entry.date}
                    onChange={(e) => {
                      const newEntries = [...entries];
                      newEntries[entryIndex].date = e.target.value;
                      setEntries(newEntries);
                    }}
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
                  <div className="relative" ref={dropdownRef}>
                    <MapPin className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
                    <input
                      type="text"
                      value={entry.location}
                      onChange={(e) => {
                        const newEntries = [...entries];
                        newEntries[entryIndex].location = e.target.value;
                        setActiveDropdownIndex(entryIndex);
                        setLocationHighlight(prev => ({ ...prev, [entryIndex]: 0 }));
                        setEntries(newEntries);
                      }}
                      onClick={() => {
                        setActiveDropdownIndex(entryIndex);
                        setLocationHighlight(prev => ({ ...prev, [entryIndex]: 0 }));
                      }}
                      onKeyDown={(e) => {
                        const filtered = locations.filter(loc => loc.toLowerCase().includes((entry.location || '').toLowerCase()));
                        const max = filtered.length - 1;
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setActiveDropdownIndex(entryIndex);
                          setLocationHighlight(prev => ({ ...prev, [entryIndex]: Math.min((prev[entryIndex] ?? 0) + 1, Math.max(0, max)) }));
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setLocationHighlight(prev => ({ ...prev, [entryIndex]: Math.max((prev[entryIndex] ?? 0) - 1, 0) }));
                        } else if (e.key === 'Enter') {
                          if (activeDropdownIndex === entryIndex && filtered.length > 0) {
                            e.preventDefault();
                            const idx = locationHighlight[entryIndex] ?? 0;
                            const chosen = filtered[Math.max(0, Math.min(idx, max))];
                            if (chosen) handleLocationSelect(chosen, entryIndex);
                          }
                        } else if (e.key === 'Escape') {
                          setActiveDropdownIndex(null);
                        }
                      }}
                      className="w-full pl-8 pr-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                      placeholder="Enter or select location"
                    />
                    <ChevronDown
                      className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 cursor-pointer"
                      size={16}
                      onClick={() => setActiveDropdownIndex(entryIndex)}
                    />
                    {activeDropdownIndex === entryIndex && locations.length > 0 && (
                      <div className="absolute z-10 w-full mt-1 bg-surface rounded-lg shadow-lg border border-gray-200 max-h-60 overflow-y-auto">
                        {locations
                          .filter(loc => loc.toLowerCase().includes((entry.location || '').toLowerCase()))
                          .map((location, i) => (
                            <button
                              key={location}
                              type="button"
                              onClick={() => handleLocationSelect(location, entryIndex)}
                              className={`w-full px-4 py-2 text-left hover:bg-gray-50 ${((locationHighlight[entryIndex] ?? 0) === i) ? 'bg-gray-100' : ''}`}
                            >
                              {location}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Type</label>
                  <select
                    value={entry.is_full_day ? 'full' : 'partial'}
                    onChange={(e) => {
                      const newEntries = [...entries];
                      newEntries[entryIndex].is_full_day = e.target.value === 'full';
                      setEntries(newEntries);
                    }}
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="full">Full Day</option>
                    <option value="partial">Partial Day</option>
                  </select>
                </div>

                {!entry.is_full_day && (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Start Time</label>
                      <input
                        type="time"
                        value={entry.start_time}
                        onChange={(e) => {
                          const newEntries = [...entries];
                          newEntries[entryIndex].start_time = e.target.value;
                          setEntries(newEntries);
                        }}
                        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">End Time</label>
                      <input
                        type="time"
                        value={entry.end_time}
                        onChange={(e) => {
                          const newEntries = [...entries];
                          newEntries[entryIndex].end_time = e.target.value;
                          setEntries(newEntries);
                        }}
                        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </>
                )}

                <div>
                  <div className="flex items-center mb-2">
                    <input
                      type="checkbox"
                      id={`lunch_break_${entry.id}`}
                      checked={entry.has_lunch_break}
                      onChange={(e) => {
                        const newEntries = [...entries];
                        newEntries[entryIndex].has_lunch_break = e.target.checked;
                        if (!e.target.checked) {
                          newEntries[entryIndex].lunch_break = null;
                        } else {
                          newEntries[entryIndex].lunch_break = '00:30';
                        }
                        setEntries(newEntries);
                      }}
                      className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                    />
                    <label
                      htmlFor={`lunch_break_${entry.id}`}
                      className="ml-2 block text-sm font-medium text-gray-700"
                    >
                      Lunch Break
                    </label>
                  </div>
                  {entry.has_lunch_break && (
                    <select
                      value={entry.lunch_break || '00:30'}
                      onChange={(e) => {
                        const newEntries = [...entries];
                        newEntries[entryIndex].lunch_break = e.target.value;
                        setEntries(newEntries);
                      }}
                      className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                    >
                      {LUNCH_BREAK_OPTIONS.map(option => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Work Type (required) - placed above Notes */}
                <div className="lg:col-span-3">
                  <label className="block text-sm font-medium text-gray-700 mb-2">Work Type (required)</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
                    {[
                      { key: 'Contract', label: 'Contract' },
                      { key: 'Time and material', label: 'Time and material' },
                      { key: 'Additional to the contract', label: 'Additional to the contract' },
                      { key: 'Other', label: 'Other' }
                    ].map((opt) => (
                      <label key={opt.key} className="flex items-center space-x-2">
                        <input
                          type="radio"
                          name={`work_type_${entryIndex}`}
                          value={opt.key}
                          checked={entry.work_type?.[0] === opt.key}
                          onChange={(e) => {
                            if (e.target.checked) {
                              const newEntries = [...entries];
                              newEntries[entryIndex].work_type = [opt.key];
                              if (opt.key !== 'Other') {
                                newEntries[entryIndex].work_type_other = null;
                              }
                              setEntries(newEntries);
                            }
                          }}
                          className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300"
                        />
                        <span className="text-sm text-gray-700">{opt.label}</span>
                      </label>
                    ))}
                  </div>

                  {/* Other text input */}
                  {entry.work_type?.[0] === 'Other' && (
                    <div className="mt-2">
                      <input
                        type="text"
                        value={entry.work_type_other || ''}
                        onChange={(e) => {
                          const newEntries = [...entries];
                          newEntries[entryIndex].work_type_other = e.target.value;
                          setEntries(newEntries);
                        }}
                        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                        placeholder="Describe other work type (optional)"
                      />
                    </div>
                  )}

                  <div className="mt-4">
                    <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
                    <textarea
                      value={entry.notes || ''}
                      onChange={(e) => {
                        const newEntries = [...entries];
                        newEntries[entryIndex].notes = e.target.value;
                        setEntries(newEntries);
                      }}
                      className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                      rows={2}
                      placeholder="Add any notes or comments..."
                    />
                  </div>
                </div>
              </div>

              {/* Expenses Section */}
              <div className="border-t pt-6">
                <div className="flex items-center justify-between mb-4">
                  <h4 className="text-lg font-medium text-gray-900">Expenses</h4>
                  <button
                    type="button"
                    onClick={() => addExpense(entryIndex)}
                    className="flex items-center text-blue-600 hover:text-blue-800"
                  >
                    <Plus className="h-4 w-4 mr-1" />
                    Add Expense
                  </button>
                </div>

                <div className="space-y-4">
                  {entry.expenses.map((expense, expenseIndex) => (
                    <div
                      key={expenseIndex}
                      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 p-4 bg-gray-50 rounded-lg relative"
                    >
                      <button
                        type="button"
                        onClick={() => removeExpense(entryIndex, expenseIndex)}
                        className="absolute top-2 right-2 text-gray-400 hover:text-gray-600"
                      >
                        <X className="h-4 w-4" />
                      </button>

                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Amount</label>
                        <div className="relative">
                          <DollarSign className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={expense.amount}
                            onChange={(e) => updateExpense(entryIndex, expenseIndex, { amount: parseFloat(e.target.value) })}
                            className="w-full pl-8 pr-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                            placeholder="0.00"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Retailer</label>
                        <div className="relative" ref={retailerDropdownRef}>
                          <Store className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
                          <input
                            type="text"
                            value={expense.retailer_name || ''}
                            onChange={(e) => updateExpense(entryIndex, expenseIndex, { retailer_name: e.target.value })}
                            onClick={() => {
                              setActiveRetailerDropdownIndex({ entry: entryIndex, expense: expenseIndex });
                              const key = `${entryIndex}-${expenseIndex}`;
                              setRetailerHighlight(prev => ({ ...prev, [key]: 0 }));
                            }}
                            onKeyDown={(e) => {
                              const key = `${entryIndex}-${expenseIndex}`;
                              const filtered = retailers.filter(r => r.name.toLowerCase().startsWith((expense.retailer_name || '').toLowerCase()));
                              const max = filtered.length - 1;
                              if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                setActiveRetailerDropdownIndex({ entry: entryIndex, expense: expenseIndex });
                                setRetailerHighlight(prev => ({ ...prev, [key]: Math.min((prev[key] ?? 0) + 1, Math.max(0, max)) }));
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                setRetailerHighlight(prev => ({ ...prev, [key]: Math.max((prev[key] ?? 0) - 1, 0) }));
                              } else if (e.key === 'Enter') {
                                if (activeRetailerDropdownIndex?.entry === entryIndex && activeRetailerDropdownIndex?.expense === expenseIndex && filtered.length > 0) {
                                  e.preventDefault();
                                  const idx = retailerHighlight[key] ?? 0;
                                  const chosen = filtered[Math.max(0, Math.min(idx, max))];
                                  if (chosen) {
                                    updateExpense(entryIndex, expenseIndex, { retailer_id: chosen.id, retailer_name: chosen.name });
                                    setActiveRetailerDropdownIndex(null);
                                  }
                                }
                              } else if (e.key === 'Escape') {
                                setActiveRetailerDropdownIndex(null);
                              }
                            }}
                            className="w-full pl-8 pr-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                            placeholder="Enter or select retailer"
                          />
                          {activeRetailerDropdownIndex?.entry === entryIndex &&
                           activeRetailerDropdownIndex?.expense === expenseIndex && (
                            <div className="absolute z-10 w-full mt-1 bg-surface rounded-lg shadow-lg border border-gray-200 max-h-60 overflow-y-auto">
                              {retailers
                                .filter(r => r.name.toLowerCase().startsWith((expense.retailer_name || '').toLowerCase()))
                                .map((retailer, i) => {
                                  const key = `${entryIndex}-${expenseIndex}`;
                                  return (
                                    <button
                                      key={retailer.id}
                                      type="button"
                                      onClick={() => {
                                        updateExpense(entryIndex, expenseIndex, {
                                          retailer_id: retailer.id,
                                          retailer_name: retailer.name
                                        });
                                        setActiveRetailerDropdownIndex(null);
                                      }}
                                      className={`w-full px-4 py-2 text-left hover:bg-gray-50 ${((retailerHighlight[key] ?? 0) === i) ? 'bg-gray-100' : ''}`}
                                    >
                                      {retailer.name}
                                    </button>
                                  );
                                })}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="lg:col-span-2">
                        <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                        <input
                          type="text"
                          value={expense.description}
                          onChange={(e) => updateExpense(entryIndex, expenseIndex, { description: e.target.value })}
                          className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
                          placeholder="Enter expense description"
                        />
                      </div>

                      <div className="lg:col-span-4">
                        <label className="block text-sm font-medium text-gray-700 mb-1">Receipt</label>
                        <div className="flex items-center space-x-4">
                          <div className="flex-1">
                            <label
                              className="flex items-center justify-center px-4 py-2 border border-gray-300 rounded-lg cursor-pointer hover:bg-gray-50"
                            >
                              <Upload className="h-4 w-4 mr-2 text-gray-500" />
                              <span className="text-sm text-gray-600">Upload Receipt</span>
                              <input
                                type="file"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) {
                                    handleFileUpload(entryIndex, expenseIndex, file);
                                  }
                                }}
                                accept="image/jpeg,image/png,image/heic,image/heif"
                                className="hidden"
                              />
                            </label>
                          </div>
                          {expense.receipt_url && (
                            <button
                              type="button"
                              onClick={() => downloadReceipt(expense.receipt_url!, `expense-${expenseIndex + 1}.jpg`)}
                              className="text-blue-600 hover:text-blue-800 text-sm underline"
                            >
                              Download Receipt
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-4">
          <button
            type="button"
            onClick={addSameDayEntry}
            className="flex items-center px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Entry
          </button>
          <button
            type="button"
            onClick={clearForm}
            disabled={isClearing}
            className="flex items-center px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 text-red-600 hover:text-red-800"
          >
            <X className="h-4 w-4 mr-2" />
            Clear Form
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="flex-1 flex items-center justify-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          > {isSubmitting ? (
              <span className="flex items-center">
                <RefreshCw className="animate-spin -ml-1 mr-2 h-5 w-5" />
                Submitting...
              </span>
            ) : (
              'Submit Entries'
            )}
          </button>
        </div>
      </form>
    </div>
  );
}