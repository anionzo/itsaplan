import type { EmailLocaleTexts } from '../types';

const INVITE_NEXT =
  'Mở lời mời để đăng nhập hoặc tạo tài khoản. Nếu bạn không mong đợi lời mời này, có thể bỏ qua email này.';

export const vi: EmailLocaleTexts = {
  linkHint: 'Hoặc mở liên kết này:',
  words: {
    someone: 'Ai đó',
    untitled: 'Chưa đặt tên',
    owner: 'owner',
    manager: 'manager',
    member: 'member',
  },
  templates: {
    reset: {
      subject: 'Đặt lại mật khẩu',
      body: 'Dùng liên kết bên dưới để đặt mật khẩu mới. Bỏ qua email này nếu bạn không yêu cầu.',
      button: 'Đặt mật khẩu mới',
    },
    verify: {
      subject: 'Xác nhận địa chỉ email',
      body: 'Dùng liên kết bên dưới để xác nhận địa chỉ này và hoàn tất đăng ký.',
      button: 'Xác nhận địa chỉ',
    },
    magic: {
      subject: 'Liên kết đăng nhập',
      body: 'Dùng liên kết bên dưới để đăng nhập. Liên kết dùng một lần và hết hạn sau ít phút.',
      button: 'Đăng nhập',
    },
    inviteProject: {
      subject: "Bạn được mời vào {project} trên It's a Plan",
      body: `{inviter} đã mời bạn tham gia {project} với vai trò {role}.\n\n${INVITE_NEXT}`,
      button: 'Mở lời mời',
    },
    inviteTeam: {
      subject: "Bạn được mời vào {team} trên It's a Plan",
      body: `{inviter} đã mời bạn tham gia nhóm {team} với vai trò {role}.\n\n${INVITE_NEXT}`,
      button: 'Mở lời mời',
    },
    assigned: {
      subject: '{ref}: được giao cho bạn',
      body: '{actor} đã giao issue này cho bạn.\n\n{ref}: {title}',
      button: 'Mở issue',
    },
    mentioned: {
      subject: '{ref}: bạn được nhắc đến',
      body: '{actor} đã nhắc đến bạn trong issue này.\n\n{ref}: {title}',
      button: 'Mở issue',
    },
    commented: {
      subject: '{ref}: bình luận mới',
      body: '{actor} đã bình luận trong issue này.\n\n{ref}: {title}',
      button: 'Mở bình luận',
    },
    stateChanged: {
      subject: '{ref}: trạng thái đổi thành {to}',
      body: '{actor} đã đổi trạng thái issue này từ {from} sang {to}.\n\n{ref}: {title}',
      button: 'Mở issue',
    },
    reacted: {
      subject: '{ref}: {actor} đã phản ứng bình luận của bạn',
      body: '{actor} đã phản ứng bình luận của bạn bằng {emoji}.\n\n{ref}: {title}',
      button: 'Mở bình luận',
    },
    documentMentioned: {
      subject: '{document}: bạn được nhắc đến',
      body: '{actor} đã nhắc đến bạn trong tài liệu này.\n\n{document}',
      button: 'Mở tài liệu',
    },
    documentCommentMentioned: {
      subject: '{document}: bạn được nhắc đến',
      body: '{actor} đã nhắc đến bạn trong một bình luận của tài liệu này.\n\n{document}',
      button: 'Mở tài liệu',
    },
    test: {
      subject: "Email thử nghiệm It's a Plan",
      body: "Nếu đọc được email này, email của It's a Plan hoạt động.",
      button: '',
    },
  },
};
