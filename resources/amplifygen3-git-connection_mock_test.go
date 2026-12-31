package resources

import (
	"context"
	"errors"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_amplifygen3"
)

func Test_Mock_AmplifyGen3GitConnection_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	// Git connections have no ARN, so no tags are looked up.
	gomock.InOrder(
		mockSvc.EXPECT().
			ListGitConnections(gomock.Any(), gomock.Eq(&amplifygen3.ListGitConnectionsInput{
				MaxResults: ptr.Int32(50),
			}), gomock.Any()).
			Return(&amplifygen3.ListGitConnectionsOutput{
				GitConnections: []amplifygen3types.GitConnectionSummary{
					{Provider: amplifygen3types.GitProviderGithub, Owner: ptr.String("example-org")},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListGitConnections(gomock.Any(), gomock.Eq(&amplifygen3.ListGitConnectionsInput{
				MaxResults: ptr.Int32(50),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&amplifygen3.ListGitConnectionsOutput{
				GitConnections: []amplifygen3types.GitConnectionSummary{
					{Provider: amplifygen3types.GitProviderGitlab, Owner: ptr.String("example-user")},
				},
			}, nil),
	)

	lister := &AmplifyGen3GitConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AmplifyGen3GitConnection)
	a.Equal(amplifygen3types.GitProviderGithub, first.Provider)
	a.Equal("example-org", *first.Owner)

	second := resources[1].(*AmplifyGen3GitConnection)
	a.Equal(amplifygen3types.GitProviderGitlab, second.Provider)
	a.Equal("example-user", *second.Owner)
}

func Test_Mock_AmplifyGen3GitConnection_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	lister := &AmplifyGen3GitConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), amplifyGen3UnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AmplifyGen3GitConnection_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	listErr := testAG3AccessDenied("ListGitConnections")
	mockSvc.EXPECT().
		ListGitConnections(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AmplifyGen3GitConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AmplifyGen3GitConnection_Properties(t *testing.T) {
	a := assert.New(t)

	connection := &AmplifyGen3GitConnection{
		Provider: amplifygen3types.GitProviderGithub,
		Owner:    ptr.String("example-org"),
	}

	props := connection.Properties()

	a.Equal("GITHUB", props.Get("Provider"))
	a.Equal("example-org", props.Get("Owner"))
	a.Equal("GITHUB:example-org", connection.String())
	a.Equal(":", (&AmplifyGen3GitConnection{}).String())
}

func Test_Mock_AmplifyGen3GitConnection_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteGitConnection(gomock.Any(), gomock.Eq(&amplifygen3.DeleteGitConnectionInput{
			Provider: amplifygen3types.GitProviderGitlab,
			Owner:    ptr.String("example-user"),
		})).
		Return(&amplifygen3.DeleteGitConnectionOutput{}, nil)

	connection := &AmplifyGen3GitConnection{
		svc:      mockSvc,
		Provider: amplifygen3types.GitProviderGitlab,
		Owner:    ptr.String("example-user"),
	}

	a.Nil(connection.Remove(context.TODO()))
}

func Test_Mock_AmplifyGen3GitConnection_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	deleteErr := testAG3AccessDenied("DeleteGitConnection")
	mockSvc.EXPECT().
		DeleteGitConnection(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	connection := &AmplifyGen3GitConnection{
		svc:      mockSvc,
		Provider: amplifygen3types.GitProviderGithub,
		Owner:    ptr.String("example-org"),
	}

	err := connection.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}
