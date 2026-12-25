package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_amplifygen3"
)

const (
	testAG3IntegrationARN1 = "arn:aws:amplifygen3:us-east-2:012345678901:integration/integration-1"
	testAG3IntegrationARN2 = "arn:aws:amplifygen3:us-east-2:012345678901:integration/integration-2"
)

func Test_Mock_AmplifyGen3IntegrationConfiguration_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListIntegrationConfigurations(gomock.Any(), gomock.Eq(&amplifygen3.ListIntegrationConfigurationsInput{
				MaxResults: ptr.Int32(50),
			}), gomock.Any()).
			Return(&amplifygen3.ListIntegrationConfigurationsOutput{
				IntegrationConfigurations: []amplifygen3types.IntegrationConfigurationSummary{
					{
						IntegrationName:   ptr.String("integration-1"),
						IntegrationArn:    ptr.String(testAG3IntegrationARN1),
						IntegrationTypeId: ptr.String("s3"),
						CreatedAt:         &created,
						UpdatedAt:         &updated,
						EnvironmentVariables: []amplifygen3types.IntegrationEnvironmentVariable{
							{Key: ptr.String("EXAMPLE_KEY"), Value: ptr.String("example-value")},
						},
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&amplifygen3.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAG3IntegrationARN1),
			})).
			Return(&amplifygen3.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListIntegrationConfigurations(gomock.Any(), gomock.Eq(&amplifygen3.ListIntegrationConfigurationsInput{
				MaxResults: ptr.Int32(50),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&amplifygen3.ListIntegrationConfigurationsOutput{
				IntegrationConfigurations: []amplifygen3types.IntegrationConfigurationSummary{
					{
						IntegrationName:   ptr.String("integration-2"),
						IntegrationArn:    ptr.String(testAG3IntegrationARN2),
						IntegrationTypeId: ptr.String("custom"),
						CreatedAt:         &created,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&amplifygen3.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAG3IntegrationARN2),
			})).
			Return(&amplifygen3.ListTagsForResourceOutput{}, nil),
	)

	lister := &AmplifyGen3IntegrationConfigurationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AmplifyGen3IntegrationConfiguration)
	a.Equal("integration-1", *first.Name)
	a.Equal(testAG3IntegrationARN1, *first.ARN)
	a.Equal("s3", *first.TypeID)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	// Environment variables can hold secrets, so they must not reach the properties.
	for key, value := range first.Properties() {
		a.NotContains(key, "EXAMPLE_KEY")
		a.NotContains(value, "example-value")
	}

	second := resources[1].(*AmplifyGen3IntegrationConfiguration)
	a.Equal("integration-2", *second.Name)
	a.Equal("custom", *second.TypeID)
	a.Empty(second.Tags)
}

func Test_Mock_AmplifyGen3IntegrationConfiguration_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	lister := &AmplifyGen3IntegrationConfigurationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), amplifyGen3UnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AmplifyGen3IntegrationConfiguration_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		ListIntegrationConfigurations(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&amplifygen3.ListIntegrationConfigurationsOutput{
			IntegrationConfigurations: []amplifygen3types.IntegrationConfigurationSummary{
				{IntegrationName: ptr.String("integration-1"), IntegrationArn: ptr.String(testAG3IntegrationARN1)},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAG3AccessDenied("ListTagsForResource"))

	lister := &AmplifyGen3IntegrationConfigurationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)
	a.Nil(resources[0].(*AmplifyGen3IntegrationConfiguration).Tags)
}

func Test_Mock_AmplifyGen3IntegrationConfiguration_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	listErr := testAG3AccessDenied("ListIntegrationConfigurations")
	mockSvc.EXPECT().
		ListIntegrationConfigurations(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AmplifyGen3IntegrationConfigurationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AmplifyGen3IntegrationConfiguration_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	integration := &AmplifyGen3IntegrationConfiguration{
		Name:      ptr.String("integration-1"),
		ARN:       ptr.String(testAG3IntegrationARN1),
		TypeID:    ptr.String("dsql"),
		CreatedAt: &created,
		UpdatedAt: &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := integration.Properties()

	a.Equal("integration-1", props.Get("Name"))
	a.Equal(testAG3IntegrationARN1, props.Get("ARN"))
	a.Equal("dsql", props.Get("TypeID"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("integration-1", integration.String())
	a.Equal("", (&AmplifyGen3IntegrationConfiguration{}).String())
}

func Test_Mock_AmplifyGen3IntegrationConfiguration_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteIntegrationConfiguration(gomock.Any(), gomock.Eq(&amplifygen3.DeleteIntegrationConfigurationInput{
			IntegrationName: ptr.String("integration-1"),
		})).
		Return(&amplifygen3.DeleteIntegrationConfigurationOutput{}, nil)

	integration := &AmplifyGen3IntegrationConfiguration{
		svc:  mockSvc,
		Name: ptr.String("integration-1"),
	}

	a.Nil(integration.Remove(context.TODO()))
}

func Test_Mock_AmplifyGen3IntegrationConfiguration_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteIntegrationConfiguration(gomock.Any(), gomock.Any()).
		Return(nil, testAG3NotFound("DeleteIntegrationConfiguration"))

	integration := &AmplifyGen3IntegrationConfiguration{
		svc:  mockSvc,
		Name: ptr.String("integration-1"),
	}

	a.Nil(integration.Remove(context.TODO()))
}

// A conflict, such as an integration that is still connected, is a plain error so it is retried. It must never
// hold, because a hold has no limit.
func Test_Mock_AmplifyGen3IntegrationConfiguration_RemoveError(t *testing.T) {
	for _, deleteErr := range []error{
		testAG3Conflict("DeleteIntegrationConfiguration"),
		testAG3Throttled("DeleteIntegrationConfiguration"),
	} {
		t.Run(deleteErr.Error(), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			mockSvc.EXPECT().
				DeleteIntegrationConfiguration(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			integration := &AmplifyGen3IntegrationConfiguration{
				svc:  mockSvc,
				Name: ptr.String("integration-1"),
			}

			err := integration.Remove(context.TODO())
			a.ErrorIs(err, deleteErr)

			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))
		})
	}
}
