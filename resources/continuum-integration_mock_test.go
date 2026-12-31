package resources

import (
	"context"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_continuum"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const (
	testContinuumIntegrationARN1 = "arn:aws:continuum:us-east-1:012345678901:integrations/integration-1"
	testContinuumIntegrationARN2 = "arn:aws:continuum:us-east-1:012345678901:integrations/integration-2"
	testContinuumKMSKeyARN       = "arn:aws:kms:us-east-1:012345678901:key/00000000-0000-0000-0000-000000000000"
)

func Test_Mock_ContinuumIntegration_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListIntegrations(gomock.Any(), gomock.Eq(&continuum.ListIntegrationsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&continuum.ListIntegrationsOutput{
				Items: []continuumtypes.IntegrationSummary{
					{
						IntegrationId:   ptr.String("integration-1"),
						IntegrationArn:  ptr.String(testContinuumIntegrationARN1),
						Name:            ptr.String("github-integration"),
						IntegrationType: continuumtypes.IntegrationTypeGithub,
						KmsKeyId:        ptr.String(testContinuumKMSKeyARN),
						CreatedAt:       &created,
						UpdatedAt:       &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&continuum.ListTagsForResourceInput{
				ResourceArn: ptr.String(testContinuumIntegrationARN1),
			})).
			Return(&continuum.ListTagsForResourceOutput{Tags: map[string]string{"env": "test"}}, nil),
		mockSvc.EXPECT().
			ListIntegrations(gomock.Any(), gomock.Eq(&continuum.ListIntegrationsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&continuum.ListIntegrationsOutput{
				Items: []continuumtypes.IntegrationSummary{
					{
						IntegrationId:   ptr.String("integration-2"),
						IntegrationArn:  ptr.String(testContinuumIntegrationARN2),
						Name:            ptr.String("s3-integration"),
						IntegrationType: continuumtypes.IntegrationTypeS3,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&continuum.ListTagsForResourceInput{
				ResourceArn: ptr.String(testContinuumIntegrationARN2),
			})).
			Return(&continuum.ListTagsForResourceOutput{}, nil),
	)

	lister := &ContinuumIntegrationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*ContinuumIntegration)
	a.Equal("integration-1", *first.ID)
	a.Equal(testContinuumIntegrationARN1, *first.ARN)
	a.Equal("github-integration", *first.Name)
	a.Equal(continuumtypes.IntegrationTypeGithub, first.Type)
	a.Equal(testContinuumKMSKeyARN, *first.KMSKeyID)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*ContinuumIntegration)
	a.Equal("integration-2", *second.ID)
	a.Equal(continuumtypes.IntegrationTypeS3, second.Type)
	a.Nil(second.KMSKeyID)
	a.Empty(second.Tags)
}

func Test_Mock_ContinuumIntegration_ListUnsupportedRegion(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	lister := &ContinuumIntegrationLister{
		svc: mockSvc,
	}

	for _, opts := range []*nuke.ListerOpts{continuumUnsupportedOpts, continuumSupplyChainOnlyOpts} {
		resources, err := lister.List(context.TODO(), opts)
		assert.Nil(t, err, opts.Region.Name)
		assert.Empty(t, resources, opts.Region.Name)
	}
}

func Test_Mock_ContinuumIntegration_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		ListIntegrations(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&continuum.ListIntegrationsOutput{
			Items: []continuumtypes.IntegrationSummary{
				{IntegrationId: ptr.String("integration-1"), IntegrationArn: ptr.String(testContinuumIntegrationARN1)},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumAccessDenied("ListTagsForResource"))

	lister := &ContinuumIntegrationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.Nil(err)
	a.Len(resources, 1)
	a.Nil(resources[0].(*ContinuumIntegration).Tags)
}

func Test_Mock_ContinuumIntegration_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	listErr := testContinuumThrottled("ListIntegrations")
	mockSvc.EXPECT().
		ListIntegrations(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &ContinuumIntegrationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
	assertContinuumNotSkipped(t, err)
}

func Test_Mock_ContinuumIntegration_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	integration := &ContinuumIntegration{
		ID:        ptr.String("integration-1"),
		ARN:       ptr.String(testContinuumIntegrationARN1),
		Name:      ptr.String("gitlab-integration"),
		Type:      continuumtypes.IntegrationTypeGitlab,
		KMSKeyID:  ptr.String(testContinuumKMSKeyARN),
		CreatedAt: &created,
		UpdatedAt: &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := integration.Properties()

	a.Equal("integration-1", props.Get("ID"))
	a.Equal(testContinuumIntegrationARN1, props.Get("ARN"))
	a.Equal("gitlab-integration", props.Get("Name"))
	a.Equal("GITLAB", props.Get("Type"))
	a.Equal(testContinuumKMSKeyARN, props.Get("KMSKeyID"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("gitlab-integration", integration.String())

	a.Equal("integration-1", (&ContinuumIntegration{ID: ptr.String("integration-1")}).String())
	a.Equal("", (&ContinuumIntegration{}).String())
}

func Test_Mock_ContinuumIntegration_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteIntegration(gomock.Any(), gomock.Eq(&continuum.DeleteIntegrationInput{
			IntegrationId: ptr.String("integration-1"),
		})).
		Return(&continuum.DeleteIntegrationOutput{}, nil)

	integration := &ContinuumIntegration{
		svc: mockSvc,
		ID:  ptr.String("integration-1"),
	}

	a.Nil(integration.Remove(context.TODO()))
}

func Test_Mock_ContinuumIntegration_RemoveNotFound(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteIntegration(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumNotFound("DeleteIntegration"))

	integration := &ContinuumIntegration{
		svc: mockSvc,
		ID:  ptr.String("integration-1"),
	}

	assert.Nil(t, integration.Remove(context.TODO()))
}

func Test_Mock_ContinuumIntegration_RemoveError(t *testing.T) {
	for _, deleteErr := range []error{
		// An environment still uses the integration. It is retried once the environment is gone.
		testContinuumConflict("DeleteIntegration"),
		testContinuumAccessDenied("DeleteIntegration"),
	} {
		t.Run(deleteErr.Error(), func(t *testing.T) {
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

			mockSvc.EXPECT().
				DeleteIntegration(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			integration := &ContinuumIntegration{
				svc: mockSvc,
				ID:  ptr.String("integration-1"),
			}

			err := integration.Remove(context.TODO())
			assert.ErrorIs(t, err, deleteErr)
			assertContinuumPlainError(t, err)
		})
	}
}
