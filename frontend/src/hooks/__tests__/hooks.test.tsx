import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryWrapper, createTestQueryClient } from '../../test/utils';
import { makeClient, makeProject } from '../../test/fixtures';
import { useAuth } from '../useAuth';
import { CLIENTS_KEY, useClients } from '../useClients';
import { useCreateProject, useDeleteProject, useProjects, useUpdateProject } from '../useProjects';

const api = vi.hoisted(() => ({
  getClients: vi.fn(),
  getProjects: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
}));

vi.mock('../../api/client', () => ({ default: api, apiClient: api }));

const setup = () => {
  const queryClient = createTestQueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  return { queryClient, invalidate, wrapper: createQueryWrapper(queryClient) };
};

describe('useAuth', () => {
  it('throws outside an AuthProvider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderHook(() => useAuth())).toThrow('useAuth must be used within an AuthProvider');
  });
});

describe('useClients', () => {
  beforeEach(() => {
    api.getClients.mockReset().mockResolvedValue({ clients: [makeClient()] });
  });

  it('fetches active clients by default', async () => {
    const { wrapper, queryClient } = setup();
    const { result } = renderHook(() => useClients(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.getClients).toHaveBeenCalledWith(false);
    expect(result.current.data?.clients).toHaveLength(1);
    expect(queryClient.getQueryData([...CLIENTS_KEY, { includeArchived: false }])).toBeDefined();
  });

  it('fetches archived clients when requested', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useClients(true), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.getClients).toHaveBeenCalledWith(true);
  });
});

describe('useProjects', () => {
  beforeEach(() => {
    api.getProjects.mockReset().mockResolvedValue({ projects: [makeProject()] });
    api.createProject.mockReset().mockResolvedValue({ message: 'ok', project: makeProject() });
    api.updateProject.mockReset().mockResolvedValue({ message: 'ok', project: makeProject() });
    api.deleteProject.mockReset().mockResolvedValue({ message: 'ok' });
  });

  it('fetches projects', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useProjects(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.projects[0].name).toBe('Website Redesign');
  });

  it('creates a project and invalidates the project list', async () => {
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useCreateProject(), { wrapper });
    const data = { name: 'P', clientId: 1, startDate: '2024-01-01' };

    await result.current.mutateAsync(data);

    expect(api.createProject).toHaveBeenCalledWith(data);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['projects'] });
  });

  it('updates a project and invalidates the project list', async () => {
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useUpdateProject(), { wrapper });

    await result.current.mutateAsync({ id: 2, data: { status: 'on-hold' } });

    expect(api.updateProject).toHaveBeenCalledWith(2, { status: 'on-hold' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['projects'] });
  });

  it('deletes a project and invalidates the project list', async () => {
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useDeleteProject(), { wrapper });

    await result.current.mutateAsync(2);

    expect(api.deleteProject).toHaveBeenCalledWith(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['projects'] });
  });
});
