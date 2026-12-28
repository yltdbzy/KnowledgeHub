import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import AuthPage from '@/pages/AuthPage';

const { signIn } = vi.hoisted(() => ({
  signIn: vi.fn(async () => ({ error: new Error('用户名或密码错误') })),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: null,
    profile: null,
    loading: false,
    signInWithUsername: signIn,
    signUpWithUsername: async () => ({ error: null }),
    signOut: async () => undefined,
    refreshProfile: async () => undefined,
  }),
}));

vi.mock('@/services/api', () => ({ usernameTaken: async () => false }));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <AuthPage />
    </MemoryRouter>,
  );
}

describe('登录页', () => {
  it('用户名不合法时给出提示，不发登录请求', () => {
    const { container } = renderPage();
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'ab' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret1' } });
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    expect(screen.getByRole('alert').textContent).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('信息齐全时调用登录，并把错误展示给用户', async () => {
    const { container } = renderPage();
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'reader_01' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret1' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);

    expect(await screen.findByText('用户名或密码错误')).toBeTruthy();
    expect(signIn).toHaveBeenCalledWith('reader_01', 'secret1');
  });
});
