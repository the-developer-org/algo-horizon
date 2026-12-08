import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';

export interface AnalyticsTokenState {
  token: string | null;
  loading: boolean;
  error: string | null;
  lastFetchedAt: number | null;
}

const initialState: AnalyticsTokenState = {
  token: null,
  loading: false,
  error: null,
  lastFetchedAt: null,
};

let inflightRequest: Promise<string> | null = null;

async function fetchAnalyticsTokenFromBackend(): Promise<string> {
  const backend = (process.env.NEXT_PUBLIC_BACKEND_URL || '').replace(/\/$/, '');
  if (!backend) {
    throw new Error('Backend URL is not configured');
  }
  const response = await fetch(`${backend}/api/admin/get-analytics-token`, {
    method: 'POST',
    cache: 'no-store',
  });
  const text = (await response.text()).trim().replace(/^"|"$/g, '');
  if (!response.ok || !text || /no valid token/i.test(text)) {
    throw new Error(text || 'No analytics token found');
  }
  return text.startsWith('Bearer ') ? text : `Bearer ${text}`;
}

export const fetchAnalyticsToken = createAsyncThunk(
  'analyticsToken/fetch',
  async () => {
    return await fetchAnalyticsTokenFromBackend();
  }
);

const analyticsTokenSlice = createSlice({
  name: 'analyticsToken',
  initialState,
  reducers: {
    setAnalyticsToken(state, action: PayloadAction<string | null>) {
      state.token = action.payload;
      state.lastFetchedAt = action.payload ? Date.now() : null;
    },
    clearAnalyticsToken(state) {
      state.token = null;
      state.lastFetchedAt = null;
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchAnalyticsToken.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchAnalyticsToken.fulfilled, (state, action) => {
        state.loading = false;
        state.token = action.payload;
        state.lastFetchedAt = Date.now();
      })
      .addCase(fetchAnalyticsToken.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Failed to fetch analytics token';
      });
  },
});

export const { setAnalyticsToken, clearAnalyticsToken } = analyticsTokenSlice.actions;

/**
 * Returns the cached analytics token from Redux if present, otherwise fetches it once and stores it in Redux.
 */
export async function getOrFetchAnalyticsToken(): Promise<string> {
  const { store } = await import('./store');
  const existing = store.getState().analyticsToken?.token;
  if (existing) return existing;

  if (!inflightRequest) {
    inflightRequest = store
      .dispatch(fetchAnalyticsToken())
      .unwrap()
      .finally(() => {
        inflightRequest = null;
      });
  }
  return inflightRequest;
}

export default analyticsTokenSlice.reducer;
